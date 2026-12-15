const express = require('express');
const sqlite3 = require('sqlite3').verbose();
const cors = require('cors');
const cron = require('node-cron');
const path = require('path');
const nodemailer = require('nodemailer');

const app = express();
app.use(cors({ limit: '50mb' }));
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));
app.use(express.static(path.join(__dirname, 'public')));

const db = new sqlite3.Database('./database.sqlite', (err) => {
    if (err) console.error('❌ เชื่อมต่อฐานข้อมูลล้มเหลว:', err.message);
    else console.log('✅ เชื่อมต่อฐานข้อมูลสำเร็จ');
});

// ตั้งค่าตัวแปรระบบ (อ่านจาก Environment Variables บน Render)
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'tsu1234';
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || 'TSU_ADMIN_TOKEN_2026';
const gmailUser = (process.env.GMAIL_USER || '').trim();
const gmailPass = (process.env.GMAIL_APP_PASSWORD || '').replace(/\s+/g, '');
const adminNotifyEmail = (process.env.NOTIFY_EMAIL || 'ruttanapol.g@tsu.ac.th').trim();

// ตั้งค่า Gmail Transporter แบบระบุ host/port/secure ชัดเจน (ลดโอกาสค้างบน Cloud)
const transporter = (gmailUser && gmailPass)
    ? nodemailer.createTransport({
        host: 'smtp.gmail.com',
        port: 587,
        secure: false,
        auth: {
            user: gmailUser,
            pass: gmailPass
        },
        connectionTimeout: 10000,
        greetingTimeout: 10000,
        socketTimeout: 15000
    })
    : null;

if (transporter) {
    transporter.verify((err) => {
        if (err) console.error('❌ Gmail SMTP ไม่พร้อมใช้งาน:', err.message);
        else console.log('✅ Gmail SMTP พร้อมส่งอีเมลแจ้งเตือน');
    });
} else {
    console.warn('⚠️ ยังไม่ได้ตั้งค่า GMAIL_USER หรือ GMAIL_APP_PASSWORD ใน Environment Variables');
}

// Middleware ตรวจสอบสิทธิ์แอดมิน
function requireAdmin(req, res, next) {
    const authHeader = req.headers['authorization'] || '';
    const token = authHeader.replace('Bearer ', '').trim();
    if (token !== ADMIN_TOKEN) {
        return res.status(401).json({ success: false, message: 'ไม่มีสิทธิ์เข้าถึง กรุณาเข้าสู่ระบบแอดมิน' });
    }
    next();
}

// ตารางคลังอุปกรณ์
db.run(`CREATE TABLE IF NOT EXISTS inventory (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT,
    detail TEXT,
    quantity INTEGER DEFAULT 1
)`);
db.run(`ALTER TABLE inventory ADD COLUMN quantity INTEGER DEFAULT 1`, () => {});

// ตารางประวัติการยืม
db.run(`CREATE TABLE IF NOT EXISTS records (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    fullName TEXT,
    email TEXT,
    faculty TEXT,
    studentId TEXT,
    phone TEXT,
    items TEXT,
    borrowQty INTEGER DEFAULT 1,
    borrowDate TEXT,
    returnDate TEXT,
    photoData TEXT,
    status TEXT,
    returnedAt TEXT
)`);
db.run(`ALTER TABLE records ADD COLUMN returnedAt TEXT`, () => {});
db.run(`ALTER TABLE records ADD COLUMN borrowQty INTEGER DEFAULT 1`, () => {});

// ล็อกอิน Admin
app.post('/api/login', (req, res) => {
    const { password } = req.body;
    if (password === ADMIN_PASSWORD) {
        res.json({ success: true, token: ADMIN_TOKEN });
    } else {
        res.status(401).json({ success: false, message: 'รหัสผ่านไม่ถูกต้อง' });
    }
});

// ดึงรายการอุปกรณ์และคำนวณจำนวนคงเหลือ (เปิดให้หน้าแรกดึงได้)
app.get('/api/items', (req, res) => {
    db.all(`SELECT * FROM inventory ORDER BY id DESC`, [], (err, items) => {
        if (err) return res.status(500).json({ error: err.message });

        db.all(`SELECT items, borrowQty FROM records WHERE status = 'pending'`, [], (err, rows) => {
            if (err) return res.status(500).json({ error: err.message });

            const result = items.map(item => {
                const borrowedCount = rows
                    .filter(r => {
                        const recItem = (r.items || '').trim();
                        return recItem === item.name || recItem.startsWith(`${item.name} (`);
                    })
                    .reduce((sum, r) => sum + (parseInt(r.borrowQty, 10) || 1), 0);

                const qty = Math.max(1, parseInt(item.quantity, 10) || 1);
                const availableCount = Math.max(0, qty - borrowedCount);

                return {
                    id: item.id,
                    name: item.name,
                    detail: item.detail,
                    quantity: qty,
                    isAvailable: availableCount > 0,
                    availableCount
                };
            });
            res.json(result);
        });
    });
});

// Admin: เพิ่มของ
app.post('/api/inventory', requireAdmin, (req, res) => {
    const { name, detail, quantity } = req.body;
    const qty = Math.max(1, parseInt(quantity, 10) || 1);
    db.run(`INSERT INTO inventory (name, detail, quantity) VALUES (?, ?, ?)`,
        [name, detail || '', qty], function (err) {
            if (err) return res.status(500).json({ error: err.message });
            res.json({ success: true, id: this.lastID });
        });
});

// Admin: แก้ไขอุปกรณ์
