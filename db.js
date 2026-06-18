const Database = require('better-sqlite3');
const path = require('path');

const db = new Database(path.join(__dirname, 'appointments.db'));

// Create tables
db.exec(`
  CREATE TABLE IF NOT EXISTS appointments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL,
    phone TEXT,
    message TEXT NOT NULL,
    appointment_date TEXT,
    appointment_time TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    status TEXT DEFAULT 'pending'
  )
`);

// Migrate existing tables - add columns if missing
try { db.exec("ALTER TABLE appointments ADD COLUMN appointment_date TEXT"); } catch(e) {}
try { db.exec("ALTER TABLE appointments ADD COLUMN appointment_time TEXT"); } catch(e) {}

db.exec(`
  CREATE TABLE IF NOT EXISTS admins (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL
  )
`);

// Insert default admin if not exists
const adminExists = db.prepare('SELECT id FROM admins WHERE username = ?').get('admin');
if (!adminExists) {
  const bcrypt = require('bcryptjs');
  const hash = bcrypt.hashSync('admin123', 10);
  db.prepare('INSERT INTO admins (username, password) VALUES (?, ?)').run('admin', hash);
}

module.exports = db;
