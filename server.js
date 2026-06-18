const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const session = require('express-session');
const nodemailer = require('nodemailer');
const path = require('path');
const db = require('./db');

const app = express();
const PORT = 3000;

// ============ EMAIL CONFIG ============
// Configure your email below to receive appointment notifications
// For Gmail: enable App Passwords at https://myaccount.google.com/apppasswords
// Then use: EMAIL_USER=you@gmail.com EMAIL_PASS=your-app-password
const EMAIL_USER = process.env.EMAIL_USER || '';
const EMAIL_PASS = process.env.EMAIL_PASS || '';
const EMAIL_TO = process.env.EMAIL_TO || '';

async function sendEmailNotification(appointment) {
  if (!EMAIL_USER || !EMAIL_PASS || !EMAIL_TO) {
    console.log('📧 Email not configured. Appointment logged below:');
    console.log(JSON.stringify(appointment, null, 2));
    return;
  }

  try {
    const transporter = nodemailer.createTransport({
      service: 'gmail',
      auth: { user: EMAIL_USER, pass: EMAIL_PASS }
    });

    await transporter.sendMail({
      from: EMAIL_USER,
      to: EMAIL_TO,
      subject: `📩 Nouveau rendez-vous - ${appointment.name}`,
      html: `
        <h2 style="color:#c9a96e;">Nouveau rendez-vous</h2>
        <table style="font-family:Inter,sans-serif;border-collapse:collapse;width:100%;max-width:500px;">
          <tr><td style="padding:8px;border-bottom:1px solid #e5ddd0;color:#7a7a7a;">Nom</td><td style="padding:8px;border-bottom:1px solid #e5ddd0;"><strong>${appointment.name}</strong></td></tr>
          <tr><td style="padding:8px;border-bottom:1px solid #e5ddd0;color:#7a7a7a;">Email</td><td style="padding:8px;border-bottom:1px solid #e5ddd0;">${appointment.email}</td></tr>
          ${appointment.phone ? `<tr><td style="padding:8px;border-bottom:1px solid #e5ddd0;color:#7a7a7a;">Téléphone</td><td style="padding:8px;border-bottom:1px solid #e5ddd0;">${appointment.phone}</td></tr>` : ''}
          ${appointment.appointment_date ? `<tr><td style="padding:8px;border-bottom:1px solid #e5ddd0;color:#7a7a7a;">Date</td><td style="padding:8px;border-bottom:1px solid #e5ddd0;">${appointment.appointment_date}</td></tr>` : ''}
          ${appointment.appointment_time ? `<tr><td style="padding:8px;border-bottom:1px solid #e5ddd0;color:#7a7a7a;">Heure</td><td style="padding:8px;border-bottom:1px solid #e5ddd0;">${appointment.appointment_time}</td></tr>` : ''}
          <tr><td style="padding:8px;border-bottom:1px solid #e5ddd0;color:#7a7a7a;">Message</td><td style="padding:8px;border-bottom:1px solid #e5ddd0;">${appointment.message}</td></tr>
        </table>
        <p style="margin-top:20px;font-family:Inter,sans-serif;font-size:12px;color:#7a7a7a;">
          Admin: <a href="https://electrical-phone-tonight-lou.trycloudflare.com/admin">Tableau de bord</a>
        </p>
      `
    });
    console.log(`📧 Email sent for appointment #${appointment.id}`);
  } catch (err) {
    console.log(`📧 Failed to send email: ${err.message}`);
  }
}

// Middleware
app.use(cors({ origin: true, credentials: true }));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(session({
  secret: 'dr-myriam-secret-key-2026',
  resave: false,
  saveUninitialized: false,
  cookie: { 
    httpOnly: true,
    maxAge: 24 * 60 * 60 * 1000 // 24 hours
  }
}));

// Auth middleware
function requireAuth(req, res, next) {
  if (!req.session.authenticated) {
    return res.status(401).json({ error: 'Non autorisé' });
  }
  next();
}

// ============ PUBLIC ENDPOINTS ============

// Get available time slots for a given date
app.get('/api/slots', (req, res) => {
  const { date } = req.query;
  if (!date) return res.status(400).json({ error: 'Date requise' });

  const day = new Date(date + 'T12:00:00').getDay();
  const isSaturday = day === 6;

  // Generate 1-hour slots
  let slots = [];
  if (isSaturday) {
    for (let h = 9; h < 13; h++) slots.push(`${h.toString().padStart(2,'0')}:00`);
  } else if (day !== 0) {
    for (let h = 9; h < 18; h++) slots.push(`${h.toString().padStart(2,'0')}:00`);
  } else {
    return res.json({ slots: [] }); // Sunday closed
  }

  // Get booked slots for this date
  const booked = db.prepare(
    'SELECT appointment_time FROM appointments WHERE appointment_date = ?'
  ).all(date).map(r => r.appointment_time);

  const available = slots.filter(s => !booked.includes(s));
  res.json({ slots: available, booked });
});

// Submit appointment
app.post('/api/appointment', (req, res) => {
  const { name, email, phone, message, appointment_date, appointment_time } = req.body;
  
  if (!name || !email || !message) {
    return res.status(400).json({ error: 'Nom, email et message sont requis' });
  }
  if (!appointment_date || !appointment_time) {
    return res.status(400).json({ error: 'Date et heure requises' });
  }

  // Check slot not already taken
  const existing = db.prepare(
    'SELECT id FROM appointments WHERE appointment_date = ? AND appointment_time = ?'
  ).get(appointment_date, appointment_time);
  if (existing) {
    return res.status(409).json({ error: 'Ce créneau est déjà réservé' });
  }

  const stmt = db.prepare(
    'INSERT INTO appointments (name, email, phone, message, appointment_date, appointment_time) VALUES (?, ?, ?, ?, ?, ?)'
  );
  const result = stmt.run(name, email, phone || null, message, appointment_date, appointment_time);
  
  const appointment = { id: result.lastInsertRowid, name, email, phone, message, appointment_date, appointment_time };
  
  // Send email notification (non-blocking)
  sendEmailNotification(appointment);

  res.json({ 
    success: true,
    message: 'Votre rendez-vous a été envoyé ! Nous vous contacterons bientôt.',
    id: result.lastInsertRowid
  });
});

// ============ ADMIN ENDPOINTS ============

// Login
app.post('/api/admin/login', (req, res) => {
  const { username, password } = req.body;

  const admin = db.prepare('SELECT * FROM admins WHERE username = ?').get(username);
  if (!admin || !bcrypt.compareSync(password, admin.password)) {
    return res.status(401).json({ error: 'Identifiants incorrects' });
  }

  req.session.authenticated = true;
  req.session.username = username;
  res.json({ success: true, username: admin.username });
});

// Logout
app.post('/api/admin/logout', (req, res) => {
  req.session.destroy();
  res.json({ success: true });
});

// Check auth status
app.get('/api/admin/check', (req, res) => {
  res.json({ authenticated: !!req.session.authenticated });
});

// Get all appointments
app.get('/api/admin/appointments', requireAuth, (req, res) => {
  const appointments = db.prepare(
    'SELECT * FROM appointments ORDER BY appointment_date DESC, appointment_time DESC'
  ).all();
  res.json(appointments);
});

// Delete appointment
app.delete('/api/admin/appointments/:id', requireAuth, (req, res) => {
  const result = db.prepare('DELETE FROM appointments WHERE id = ?').run(req.params.id);
  if (result.changes === 0) {
    return res.status(404).json({ error: 'Rendez-vous introuvable' });
  }
  res.json({ success: true, message: 'Rendez-vous supprimé' });
});

// Update admin password
app.put('/api/admin/password', requireAuth, (req, res) => {
  const { currentPassword, newPassword } = req.body;
  const admin = db.prepare('SELECT * FROM admins WHERE username = ?').get(req.session.username);
  
  if (!bcrypt.compareSync(currentPassword, admin.password)) {
    return res.status(401).json({ error: 'Mot de passe actuel incorrect' });
  }

  const hash = bcrypt.hashSync(newPassword, 10);
  db.prepare('UPDATE admins SET password = ? WHERE id = ?').run(hash, admin.id);
  res.json({ success: true, message: 'Mot de passe mis à jour' });
});

// ============ ADMIN HTML PAGE ============

app.get('/admin', (req, res) => {
  res.sendFile(path.join(__dirname, 'admin.html'));
});

// ============ START ============

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Backend running on port ${PORT}`);
});
