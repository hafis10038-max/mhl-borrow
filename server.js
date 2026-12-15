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

function getBangkokDateStr(offsetDays = 0) {
    const now = new Date(Date.now() + offsetDays * 24 * 60 * 60 * 1000);
    return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Bangkok',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    }).format(now);
}

async function postToGoogleScript({ toEmails = [], subject, text }) {
    if (!googleScriptUrl) return false;

    const recipients = toEmails
        .filter(Boolean)
        .map((addr) => addr.trim())
        .filter(Boolean)
        .filter((addr, idx, arr) => arr.indexOf(addr) === idx)
        .join(', ');

    if (!recipients) return false;

    const response = await fetch(googleScriptUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            to: recipients,
            subject,
            text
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
    const text = [
        'มีการบันทึกคำขอยืมอุปกรณ์ใหม่ในระบบ',
        '----------------------------------------',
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

    return postToGoogleScript({
        toEmails: [adminNotifyEmail, cleanEmail],
        subject: `แจ้งเตือนการยืมอุปกรณ์: ${items}`,
        text
    });
}

async function sendReturnNotificationEmail(record, returnedAtIso) {
    const text = [
        'ยืนยันการรับคืนอุปกรณ์เรียบร้อยแล้ว',
        '----------------------------------------',
        `ผู้ยืม: ${record.fullName || '-'}`,
        `คณะ/หน่วยงาน: ${record.faculty || '-'}`,
        `รหัสนิสิต: ${record.studentId || '-'}`,
        `เบอร์โทร: ${record.phone || '-'}`,
        `รายการที่คืน: ${record.items || '-'}`,
        `จำนวน: ${record.borrowQty || 1} ชิ้น`,
        `วันที่ยืม: ${record.borrowDate || '-'}`,
        `กำหนดคืน: ${record.returnDate || '-'}`,
        `วันที่/เวลาที่รับคืน: ${returnedAtIso}`
    ].join('\n');

    return postToGoogleScript({
        toEmails: [adminNotifyEmail, record.email],
        subject: `รับคืนอุปกรณ์แล้ว: ${record.items || '-'}`,
        text
    });
}

async function sendDueReminderEmail(record, reminderType) {
    let headerText = '';
    let subjectPrefix = '';

    if (reminderType === 'tomorrow') {
        headerText = 'แจ้งเตือนล่วงหน้า: จะครบกำหนดคืนอุปกรณ์ในวันพรุ่งนี้ (เหลือเวลาอีก 1 วัน)';
        subjectPrefix = 'แจ้งเตือนก่อนกำหนดคืน 1 วัน';
    } else if (reminderType === 'today') {
        headerText = 'แจ้งเตือนวันนี้: วันนี้เป็นวันกำหนดคืนอุปกรณ์ กรุณานำส่งคืนตามกำหนด';
        subjectPrefix = 'แจ้งเตือนวันกำหนดคืน';
    } else {
        headerText = 'แจ้งเตือนเลยกำหนดคืน: รายการนี้เลยวันกำหนดคืนแล้ว กรุณานำอุปกรณ์มาคืนโดยด่วน';
        subjectPrefix = 'แจ้งเตือนเลยกำหนดคืน';
    }

    const text = [
        headerText,
        '----------------------------------------',
        `ผู้ยืม: ${record.fullName || '-'}`,
        `คณะ/หน่วยงาน: ${record.faculty || '-'}`,
        `รหัสนิสิต: ${record.studentId || '-'}`,
        `เบอร์โทร: ${record.phone || '-'}`,
        `อีเมลผู้ยืม: ${record.email || '-'}`,
        `รายการที่ยืม: ${record.items || '-'}`,
        `จำนวน: ${record.borrowQty || 1} ชิ้น`,
        `วันที่ยืม: ${record.borrowDate || '-'}`,
        `กำหนดคืน: ${record.returnDate || '-'}`
    ].join('\n');

    return postToGoogleScript({
        toEmails: [adminNotifyEmail, record.email],
        subject: `${subjectPrefix}: ${record.items || '-'}`,
        text
    });
}

function processDueReminders() {
    if (!googleScriptUrl) return;

    const todayStr = getBangkokDateStr(0);
    const tomorrowStr = getBangkokDateStr(1);

    db.all(`SELECT * FROM records WHERE status = 'pending'`, [], (err, rows) => {
        if (err) {
            console.error('❌ ดึงรายการรอคืนเพื่อแจ้งเตือนล้มเหลว:', err.message);
            return;
        }

        rows.forEach((record) => {
            const dueDateStr = (record.returnDate || '').trim();
            if (!dueDateStr) return;
            if (record.lastReminderDate === todayStr) return;

            let reminderType = null;
            if (dueDateStr === tomorrowStr) {
                reminderType = 'tomorrow';
            } else if (dueDateStr === todayStr) {
                reminderType = 'today';
            } else if (dueDateStr < todayStr) {
                reminderType = 'overdue';
            }

            if (!reminderType) return;

            sendDueReminderEmail(record, reminderType)
                .then(() => {
                    db.run(
                        `UPDATE records SET lastReminderDate = ? WHERE id = ?`,
                        [todayStr, record.id],
                        (updateErr) => {
                            if (updateErr) {
                                console.error('❌ อัปเดต lastReminderDate ไม่สำเร็จ:', updateErr.message);
                            }
                        }
                    );
                    console.log(`⏰ ส่งแจ้งเตือน (${reminderType}) สำหรับรายการ #${record.id} สำเร็จ`);
                })
                .catch((mailErr) => {
                    console.error(`❌ ส่งแจ้งเตือน (${reminderType}) สำหรับรายการ #${record.id} ไม่สำเร็จ:`, mailErr.message);
                });
        });
    });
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
    returnedAt TEXT,
    lastReminderDate TEXT
)`);
db.run(`ALTER TABLE records ADD COLUMN returnedAt TEXT`, (err) => {});
db.run(`ALTER TABLE records ADD COLUMN borrowQty INTEGER DEFAULT 1`, (err) => {});
db.run(`ALTER TABLE records ADD COLUMN lastReminderDate TEXT`, (err) => {});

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
                    console.log('📧 ส่งอีเมลแจ้งเตือนการยืมผ่าน Google Apps Script สำเร็จ');
                })
                .catch((mailErr) => {
                    console.error('❌ ส่งอีเมลแจ้งเตือนการยืมไม่สำเร็จ:', mailErr.message);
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

// Admin กดรับคืน + ส่งอีเมลแจ้งเตือนรับคืนแล้วแบบเบื้องหลัง
app.put('/api/return/:id', (req, res) => {
    const returnedTime = new Date().toISOString();
    const recordId = req.params.id;

    db.get(`SELECT * FROM records WHERE id = ?`, [recordId], (getErr, record) => {
        if (getErr) return res.status(500).json({ error: getErr.message });
        if (!record) return res.status(404).json({ error: 'ไม่พบรายการยืม' });

        db.run(`UPDATE records SET status = 'returned', returnedAt = ? WHERE id = ?`, [returnedTime, recordId], function (err) {
            if (err) return res.status(500).json({ error: err.message });

            const emailQueued = Boolean(googleScriptUrl);
            res.json({ success: true, emailQueued });

            if (emailQueued) {
                sendReturnNotificationEmail(record, returnedTime)
                    .then(() => {
                        console.log(`📧 ส่งอีเมลแจ้งเตือนรับคืนรายการ #${recordId} สำเร็จ`);
                    })
                    .catch((mailErr) => {
                        console.error(`❌ ส่งอีเมลแจ้งเตือนรับคืนรายการ #${recordId} ไม่สำเร็จ:`, mailErr.message);
                    });
            }
        });
    });
});

// ==========================================
// ระบบทำงานอัตโนมัติ (Cron Jobs)
// ==========================================

// แจ้งเตือนทุกวันเวลา 08:00 น. ตามเวลาประเทศไทย (Asia/Bangkok)
// ครอบคลุม: ก่อนกำหนดคืน 1 วัน, วันกำหนดคืน และแจ้งเตือนซ้ำทุกวันเมื่อเลยกำหนด
cron.schedule('0 8 * * *', () => {
    console.log('⏰ [08:00 เวลาไทย] เริ่มตรวจสอบรายการใกล้ถึงกำหนดคืนและเลยกำหนดคืน...');
    processDueReminders();
}, {
    timezone: 'Asia/Bangkok'
});

// ระบบลบประวัติ 24 ชม.
cron.schedule('0 * * * *', () => {
    const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

    db.run(`DELETE FROM records WHERE status = 'returned' AND returnedAt < ?`, [twentyFourHoursAgo], function (err) {
        if (err) console.error('❌ Error auto-deleting:', err.message);
        else if (this.changes > 0) console.log(`🗑️ ลบประวัติการคืนที่เกิน 24 ชม. อัตโนมัติสำเร็จจำนวน ${this.changes} รายการ`);
    });
});

// เปลี่ยน PORT เป็นค่าจาก Render หรือ 3000
app.listen(process.env.PORT || 3000, () => console.log('🚀 TSU Server running at port ' + (process.env.PORT || 3000)));
