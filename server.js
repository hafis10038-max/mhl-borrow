const express = require('express');
const sqlite3 = require('sqlite3').verbose();
const cors = require('cors');
const cron = require('node-cron');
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

// ตั้งค่าตัวแปรระบบ (อ่านจาก Environment Variables บน Render)
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'tsu1234';
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || 'TSU_ADMIN_TOKEN_2026';
const emailApiKey = (process.env.BREVO_API_KEY || process.env.EMAIL_API_KEY || '').trim();
const senderEmail = (process.env.SENDER_EMAIL || process.env.GMAIL_USER || '').trim();
const adminNotifyEmail = (process.env.NOTIFY_EMAIL || 'ruttanapol.g@tsu.ac.th').trim();

if (emailApiKey && senderEmail) {
    console.log('✅ พร้อมส่งอีเมลแจ้งเตือนผ่าน HTTPS API (พ้นบล็อก SMTP ของ Render)');
} else {
    console.warn('⚠️ ยังไม่ได้ตั้งค่า BREVO_API_KEY หรือ SENDER_EMAIL ใน Environment Variables');
}

async function sendBorrowNotificationEmail({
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
    if (!emailApiKey || !senderEmail) return false;

    const toList = [adminNotifyEmail, cleanEmail]
        .filter(Boolean)
        .filter((addr, idx, arr) => arr.indexOf(addr) === idx)
        .map((email) => ({ email }));

    if (toList.length === 0) return false;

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

    const response = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
            'accept': 'application/json',
            'api-key': emailApiKey,
            'content-type': 'application/json'
        },
        body: JSON.stringify({
            sender: { name: 'ระบบยืมของ TSU', email: senderEmail },
            to: toList,
            subject: `แจ้งเตือนการยืมอุปกรณ์: ${items}`,
            textContent
        })
    });

    if (!response.ok) {
        const errBody = await response.text();
        throw new Error(`HTTP ${response.status}: ${errBody}`);
    }

    return true;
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
app.put('/api/inventory/:id', requireAdmin, (req, res) => {
    const { name, detail, quantity } = req.body;
    const qty = Math.max(1, parseInt(quantity, 10) || 1);
    db.run(`UPDATE inventory SET name = ?, detail = ?, quantity = ? WHERE id = ?`,
        [name, detail || '', qty, req.params.id], function (err) {
            if (err) return res.status(500).json({ error: err.message });
            res.json({ success: true });
        });
});

// Admin: ลบของ
app.delete('/api/inventory/:id', requireAdmin, (req, res) => {
    db.run(`DELETE FROM inventory WHERE id = ?`, [req.params.id], function (err) {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ success: true });
    });
});

// ยืนยันการยืมของ + ส่งอีเมลแจ้งเตือนเข้า Gmail ผ่าน HTTPS API แบบเบื้องหลัง
app.post('/api/borrow', (req, res) => {
    const {
        fullName,
        email,
        faculty,
        studentId,
        phone,
        items,
        borrowQty,
        borrowDate,
        returnDate,
        photoData
    } = req.body;

    const cleanEmail = (email || '').trim();
    const finalQty = Math.max(1, parseInt(borrowQty, 10) || 1);

    const sql = `INSERT INTO records
        (fullName, email, faculty, studentId, phone, items, borrowQty, borrowDate, returnDate, photoData, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`;

    db.run(
        sql,
        [fullName, cleanEmail, faculty, studentId || '-', phone, items, finalQty, borrowDate, returnDate, photoData],
        function (err) {
            if (err) return res.status(500).json({ error: err.message });

            const recordId = this.lastID;
            const emailConfigured = Boolean(emailApiKey && senderEmail);
            res.json({ success: true, id: recordId, emailQueued: emailConfigured });

            if (emailConfigured) {
                sendBorrowNotificationEmail({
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
                        console.log('📧 ส่งอีเมลแจ้งเตือนเข้า Gmail สำเร็จ');
                    })
                    .catch((mailErr) => {
                        console.error('❌ ส่งอีเมลไม่สำเร็จ:', mailErr.message);
                    });
            }
        }
    );
});

// Admin: ดึงประวัติการยืม
app.get('/api/records', requireAdmin, (req, res) => {
    db.all(`SELECT * FROM records ORDER BY id DESC`, [], (err, rows) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json(rows);
    });
});

// Admin: กดรับคืน
app.put('/api/return/:id', requireAdmin, (req, res) => {
    const returnedTime = new Date().toISOString();
    db.run(`UPDATE records SET status = 'returned', returnedAt = ? WHERE id = ?`, [returnedTime, req.params.id], function (err) {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ success: true });
    });
});

// ระบบลบประวัติการคืนที่เกิน 24 ชั่วโมงทุกชั่วโมง
cron.schedule('0 * * * *', () => {
    const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    db.run(`DELETE FROM records WHERE status = 'returned' AND returnedAt < ?`, [twentyFourHoursAgo], function (err) {
        if (err) console.error('❌ Error auto-deleting:', err.message);
        else if (this.changes > 0) console.log(`🗑️ ลบประวัติการคืนที่เกิน 24 ชม. อัตโนมัติ ${this.changes} รายการ`);
    });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`🚀 TSU Server running at port ${PORT}`));
