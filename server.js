const express = require('express');
const sqlite3 = require('sqlite3').verbose();
const cors = require('cors');
const cron = require('node-cron');
const moment = require('moment');
const path = require('path');

const app = express();
app.use(cors({ limit: '50mb' }));
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));
app.use(express.static(path.join(__dirname, 'public')));

const db = new sqlite3.Database('./database.sqlite', (err) => {
    if (err) console.error('❌ เชื่อมต่อฐานข้อมูลล้มเหลว:', err.message);
    else console.log('✅ เชื่อมต่อฐานข้อมูลสำเร็จ');
});

const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'tsu1234';
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || 'TSU_ADMIN_TOKEN';
const googleScriptUrl = (process.env.GOOGLE_SCRIPT_URL || '').trim();
const adminNotifyEmail = (process.env.NOTIFY_EMAIL || 'ruttanapol.g@tsu.ac.th').trim();

if (googleScriptUrl) {
    console.log('✅ พร้อมส่งอีเมลแจ้งเตือนผ่าน Google Apps Script');
} else {
    console.warn('⚠️ ยังไม่ได้ตั้งค่า GOOGLE_SCRIPT_URL ใน Environment Variables');
}

async function sendEmailViaGoogleScript({
    fullName,
    cleanEmail,
    faculty,
    studentId,
    phone,
    items,
    finalQty,
    borrowDate,
    returnDate
}) {
    if (!googleScriptUrl) return false;

    const recipients = [adminNotifyEmail, cleanEmail]
        .filter(Boolean)
        .filter((addr, idx, arr) => arr.indexOf(addr) === idx)
        .join(', ');

    if (!recipients) return false;

    const textContent = [
        `มีการบันทึกคำขอยืมอุปกรณ์ใหม่ในระบบ`,
        `----------------------------------------`,
        `ผู้ยืม: ${fullName}`,
        `คณะ/หน่วยงาน: ${faculty}`,
        `รหัสนิสิต: ${studentId || '-'}`,
        `เบอร์โทร: ${phone}`,
        `อีเมลผู้ยืม: ${cleanEmail || '-'}`,
        `รายการที่ยืม: ${items}`,
        `จำนวน: ${finalQty} ชิ้น`,
        `วันที่ยืม: ${borrowDate}`,
        `กำหนดคืน: ${returnDate}`
    ].join('\n');

    const response = await fetch(googleScriptUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            to: recipients,
            subject: `แจ้งเตือนการยืมอุปกรณ์: ${items}`,
            text: textContent
        })
    });

    if (!response.ok) {
        const errBody = await response.text();
        throw new Error(`HTTP ${response.status}: ${errBody}`);
    }

    const result = await response.json();
    if (!result.success) {
        throw new Error(result.error || 'Google Script ส่งเมลไม่สำเร็จ');
    }

    return true;
}

// ตารางคลังอุปกรณ์
db.run(`CREATE TABLE IF NOT EXISTS inventory (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT,
    detail TEXT,
    quantity INTEGER DEFAULT 1
)`);
db.run(`ALTER TABLE inventory ADD COLUMN quantity INTEGER DEFAULT 1`, (err) => {});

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
db.run(`ALTER TABLE records ADD COLUMN returnedAt TEXT`, (err) => {});
db.run(`ALTER TABLE records ADD COLUMN borrowQty INTEGER DEFAULT 1`, (err) => {});

// ล็อกอิน Admin
app.post('/api/login', (req, res) => {
    const { password } = req.body;
    if (password === ADMIN_PASSWORD) {
        res.json({ success: true, token: ADMIN_TOKEN });
    } else {
        res.status(401).json({ success: false, message: 'รหัสผ่านไม่ถูกต้อง' });
    }
});

// ดึงรายการอุปกรณ์
app.get('/api/items', (req, res) => {
    db.all(`SELECT * FROM inventory ORDER BY id DESC`, [], (err, items) => {
        if (err) return res.status(500).json({ error: err.message });

        db.all(`SELECT items, borrowQty FROM records WHERE status = 'pending'`, [], (err, rows) => {
            if (err) return res.status(500).json({ error: err.message });

            const result = items.map(item => {
                const borrowedCount = rows
                    .filter(r => r.items === item.name || r.items.startsWith(item.name + ' (จำนวน:'))
                    .reduce((sum, r) => sum + (r.borrowQty || 1), 0);

                const qty = item.quantity || 1;
                const availableCount = qty - borrowedCount;

                return {
                    id: item.id,
                    name: item.name,
                    detail: item.detail,
                    quantity: qty,
                    isAvailable: availableCount > 0,
                    availableCount: availableCount
                };
            });
            res.json(result);
        });
    });
});

// Admin: เพิ่มของ
app.post('/api/inventory', (req, res) => {
    const { name, detail, quantity } = req.body;
    db.run(`INSERT INTO inventory (name, detail, quantity) VALUES (?, ?, ?)`,
        [name, detail || '', quantity || 1], function (err) {
            if (err) return res.status(500).json({ error: err.message });
            res.json({ success: true, id: this.lastID });
        });
});

// Admin: แก้ไขอุปกรณ์
app.put('/api/inventory/:id', (req, res) => {
    const { name, detail, quantity } = req.body;
    db.run(`UPDATE inventory SET name = ?, detail = ?, quantity = ? WHERE id = ?`,
        [name, detail || '', quantity || 1, req.params.id], function (err) {
            if (err) return res.status(500).json({ error: err.message });
            res.json({ success: true });
        });
});

// Admin: ลบของ
app.delete('/api/inventory/:id', (req, res) => {
    db.run(`DELETE FROM inventory WHERE id = ?`, [req.params.id], function (err) {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ success: true });
    });
});

// ยืนยันการยืมของ + ส่งอีเมลแจ้งเตือนผ่าน Google Apps Script แบบเบื้องหลัง
app.post('/api/borrow', (req, res) => {
    const { fullName, email, faculty, studentId, phone, items, borrowQty, borrowDate, returnDate, photoData } = req.body;
    const cleanEmail = (email || '').trim();
    const finalQty = borrowQty || 1;

    const sql = `INSERT INTO records (fullName, email, faculty, studentId, phone, items, borrowQty, borrowDate, returnDate, photoData, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`;

    db.run(sql, [fullName, cleanEmail, faculty, studentId || '-', phone, items, finalQty, borrowDate, returnDate, photoData], function (err) {
        if (err) return res.status(500).json({ error: err.message });

        const recordId = this.lastID;
        const emailQueued = Boolean(googleScriptUrl);
        res.json({ success: true, id: recordId, emailQueued });

        if (emailQueued) {
            sendEmailViaGoogleScript({
                fullName,
                cleanEmail,
                faculty,
                studentId,
                phone,
                items,
                finalQty,
                borrowDate,
                returnDate
            })
                .then(() => {
                    console.log('📧 ส่งอีเมลผ่าน Google Apps Script สำเร็จ');
                })
                .catch((mailErr) => {
                    console.error('❌ ส่งอีเมลผ่าน Google Script ไม่สำเร็จ:', mailErr.message);
                });
        }
    });
});

app.get('/api/records', (req, res) => {
    db.all(`SELECT * FROM records ORDER BY id DESC`, [], (err, rows) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json(rows);
    });
});

// Admin กดรับคืน
app.put('/api/return/:id', (req, res) => {
    const returnedTime = new Date().toISOString();
    db.run(`UPDATE records SET status = 'returned', returnedAt = ? WHERE id = ?`, [returnedTime, req.params.id], function (err) {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ success: true });
    });
});

// ==========================================
// ระบบทำงานอัตโนมัติ (Cron Jobs)
// ==========================================

// 1. ระบบลบประวัติ 24 ชม.
cron.schedule('0 * * * *', () => {
    const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

    db.run(`DELETE FROM records WHERE status = 'returned' AND returnedAt < ?`, [twentyFourHoursAgo], function (err) {
        if (err) console.error('❌ Error auto-deleting:', err.message);
        else if (this.changes > 0) console.log(`🗑️ ลบประวัติการคืนที่เกิน 24 ชม. อัตโนมัติสำเร็จจำนวน ${this.changes} รายการ`);
    });
});

// เปลี่ยน PORT เป็นค่าจาก Render หรือ 3000
app.listen(process.env.PORT || 3000, () => console.log('🚀 TSU Server running at port ' + (process.env.PORT || 3000)));
