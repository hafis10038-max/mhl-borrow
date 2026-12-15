function getAuthHeaders() {
    const token = localStorage.getItem('tsu_auth') || '';
    return {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
    };
}

document.addEventListener('DOMContentLoaded', () => {
    // 1. หน้า Login
    const loginForm = document.getElementById('loginForm');
    if (loginForm) {
        loginForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const password = document.getElementById('adminPassword').value;
            const res = await fetch('/api/login', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ password })
            });
            const data = await res.json();
            if (data.success) {
                localStorage.setItem('tsu_auth', data.token);
                window.location.href = 'admin.html';
            } else {
                Swal.fire('ข้อผิดพลาด', 'รหัสผ่านไม่ถูกต้อง', 'error');
            }
        });
    }

    // 2. หน้า Index (หน้าแรก)
    const itemGrid = document.getElementById('itemGrid');
    if (itemGrid) {
        loadFrontendEquipment();
        loadSavedUserInfo();

        const returnDateInput = document.getElementById('returnDate');
        if (returnDateInput) returnDateInput.min = new Date().toISOString().split('T')[0];

        const regQtyInput = document.getElementById('regularBorrowQty');
        if (regQtyInput) {
            regQtyInput.addEventListener('input', () => {
                const maxVal = parseInt(regQtyInput.max, 10);
                const curVal = parseInt(regQtyInput.value, 10);
                if (!isNaN(maxVal) && maxVal > 0 && curVal > maxVal) {
                    regQtyInput.value = maxVal;
                } else if (!isNaN(curVal) && curVal < 1) {
                    regQtyInput.value = 1;
                }
            });
        }

        const photoInput = document.getElementById('itemPhoto');
        let selectedFileBase64 = "";

        photoInput.addEventListener('change', function (e) {
            const file = e.target.files[0];
            if (file) {
                const reader = new FileReader();
                reader.onload = function (event) {
                    const img = new Image();
                    img.onload = function () {
                        const canvas = document.createElement('canvas');
                        const MAX_WIDTH = 800;
                        const scaleSize = img.width > MAX_WIDTH ? MAX_WIDTH / img.width : 1;
                        canvas.width = img.width * scaleSize;
                        canvas.height = img.height * scaleSize;

                        const ctx = canvas.getContext('2d');
                        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

                        selectedFileBase64 = canvas.toDataURL('image/jpeg', 0.7);
                        document.getElementById('photoPreview').src = selectedFileBase64;
                        document.getElementById('photoPreviewContainer').style.display = 'block';
                    };
                    img.src = event.target.result;
                };
                reader.readAsDataURL(file);
            } else {
                selectedFileBase64 = "";
            }
        });

        // ส่งข้อมูลแบบฟอร์มยืม
        document.getElementById('borrowForm').addEventListener('submit', async (e) => {
            e.preventDefault();
            if (!selectedFileBase64) {
                Swal.fire('เตือน', 'กรุณาแนบรูปถ่าย', 'warning');
                return;
            }

            saveUserInfo();
            Swal.fire({ title: 'กำลังบันทึกข้อมูล...', allowOutsideClick: false, didOpen: () => Swal.showLoading() });

            const selectedItemValue = document.getElementById('selectedItemName').value;
            let finalItemName = selectedItemValue;
            let finalQty = 1;

            if (selectedItemValue === 'other') {
                const oName = document.getElementById('otherItemName').value.trim();
                const oQty = document.getElementById('otherItemQty').value;
                finalQty = Math.max(1, parseInt(oQty, 10) || 1);
                finalItemName = `${oName} (จำนวน: ${finalQty} ชิ้น)`;
            } else {
                const maxAllowed = regQtyInput ? (parseInt(regQtyInput.max, 10) || 1) : 1;
                finalQty = regQtyInput ? Math.min(maxAllowed, Math.max(1, parseInt(regQtyInput.value, 10) || 1)) : 1;
                finalItemName = `${selectedItemValue} (จำนวน: ${finalQty} ชิ้น)`;
            }

            const formData = {
                fullName: document.getElementById('fullName').value,
                email: document.getElementById('email').value,
                faculty: document.getElementById('faculty').value,
                studentId: document.getElementById('studentId').value,
                phone: document.getElementById('phone').value,
                items: finalItemName,
                borrowQty: finalQty,
                borrowDate: new Date().toISOString().split('T')[0],
                returnDate: document.getElementById('returnDate').value,
                photoData: selectedFileBase64
            };

            try {
                const res = await fetch('/api/borrow', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(formData)
                });
                const data = await res.json();

                if (res.ok && data.success) {
                    const msg = data.emailQueued
                        ? 'บันทึกข้อมูลเรียบร้อย ระบบกำลังส่งอีเมลแจ้งเตือน'
                        : 'บันทึกข้อมูลเรียบร้อย (ยังไม่ได้ตั้งค่าอีเมลแจ้งเตือน)';
                    selectedFileBase64 = "";
                    Swal.fire('สำเร็จ', msg, 'success').then(() => {
                        cancelBorrow();
                        loadFrontendEquipment();
                    });
                } else {
                    Swal.fire('ข้อผิดพลาด', data.message || 'ส่งข้อมูลไม่สำเร็จ', 'error');
                }
            } catch (err) {
                Swal.fire('Error', 'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์', 'error');
            }
        });
    }

    if (document.getElementById('inventoryTableBody')) {
        if (!localStorage.getItem('tsu_auth')) {
            window.location.href = 'login.html';
            return;
        }
        loadAdminData();
    }
});

function saveUserInfo() {
    localStorage.setItem('tsu_name', document.getElementById('fullName').value);
    localStorage.setItem('tsu_email', document.getElementById('email').value);
    localStorage.setItem('tsu_faculty', document.getElementById('faculty').value);
    localStorage.setItem('tsu_studentId', document.getElementById('studentId').value);
    localStorage.setItem('tsu_phone', document.getElementById('phone').value);
}

function loadSavedUserInfo() {
    if (localStorage.getItem('tsu_name')) document.getElementById('fullName').value = localStorage.getItem('tsu_name');
    if (localStorage.getItem('tsu_email')) document.getElementById('email').value = localStorage.getItem('tsu_email');
    if (localStorage.getItem('tsu_faculty')) document.getElementById('faculty').value = localStorage.getItem('tsu_faculty');
    if (localStorage.getItem('tsu_studentId')) document.getElementById('studentId').value = localStorage.getItem('tsu_studentId');
    if (localStorage.getItem('tsu_phone')) document.getElementById('phone').value = localStorage.getItem('tsu_phone');
}

async function loadFrontendEquipment() {
    const itemGrid = document.getElementById('itemGrid');
    const res = await fetch('/api/items');
    const items = await res.json();
    itemGrid.innerHTML = '';

    items.forEach(item => {
        const statusClass = item.isAvailable ? 'status-avail' : 'status-busy';
        const cardClass = item.isAvailable ? 'card-avail' : 'card-busy';
        const qtyText = item.availableCount !== undefined ? `(เหลือ ${item.availableCount} ชิ้น)` : '';
        const statusText = item.isAvailable ? `ว่างพร้อมยืม ${qtyText}` : 'ถูกยืมครบแล้ว';
        const btnState = item.isAvailable ? '' : 'disabled';

        itemGrid.innerHTML += `
            <div class="item-card ${cardClass}" style="padding:20px; background:white; border-radius:12px; box-shadow:0 2px 10px rgba(0,0,0,0.05); display:flex; flex-direction:column; justify-content:space-between;">
                <div>
                    <h3 style="color:#0b3d6e; font-size:1.2rem;">${item.name}</h3>
                    <p style="color:#555; font-size:0.9rem; margin-top:5px; margin-bottom:15px;">${item.detail || '-'}</p>
                </div>
                <div>
                    <div class="badge-status ${statusClass}" style="margin-bottom:10px; display:inline-block;">${statusText}</div>
                    <button class="btn-borrow" ${btnState} onclick="selectItemToBorrow('${item.name.replace(/'/g, "\\'")}', ${item.availableCount})">ขอยืม</button>
                </div>
            </div>
        `;
    });

    itemGrid.innerHTML += `
        <div class="item-card card-avail" style="padding:20px; background:white; border-radius:12px; box-shadow:0 2px 10px rgba(0,0,0,0.05); display:flex; flex-direction:column; justify-content:space-between;">
            <div>
                <h3 style="color:#0b3d6e; font-size:1.2rem;">อื่นๆ (ระบุเอง)</h3>
                <p style="color:#555; font-size:0.9rem; margin-top:5px; margin-bottom:15px;">ต้องการยืมอุปกรณ์นอกเหนือจากรายการที่มี</p>
            </div>
            <div>
                <button class="btn-borrow" onclick="selectItemToBorrow('other')">ขอยืมรายการนี้</button>
            </div>
        </div>
    `;
}

function selectItemToBorrow(name, maxAvailable = 1) {
    const otherContainer = document.getElementById('otherItemContainer');
    const otherName = document.getElementById('otherItemName');
    const otherQty = document.getElementById('otherItemQty');
    const regularQtyContainer = document.getElementById('regularQtyContainer');
    const regularQtyInput = document.getElementById('regularBorrowQty');

    if (name === 'other') {
        document.getElementById('selectedItemName').value = 'other';
        document.getElementById('selectedItemTitle').innerText = 'กำลังเลือก: ระบุอุปกรณ์เอง';

        if (otherContainer) otherContainer.style.display = 'block';
        if (otherName) otherName.required = true;
        if (otherQty) otherQty.required = true;

        if (regularQtyContainer) regularQtyContainer.style.display = 'none';
        if (regularQtyInput) regularQtyInput.required = false;
    } else {
        const safeMax = Math.max(1, parseInt(maxAvailable, 10) || 1);
        document.getElementById('selectedItemName').value = name;
        document.getElementById('selectedItemTitle').innerText = 'กำลังเลือก: ' + name;

        if (otherContainer) otherContainer.style.display = 'none';
        if (otherName) { otherName.required = false; otherName.value = ''; }
        if (otherQty) { otherQty.required = false; otherQty.value = ''; }

        if (regularQtyContainer) regularQtyContainer.style.display = 'block';
        if (regularQtyInput) {
            regularQtyInput.required = true;
            regularQtyInput.min = 1;
            regularQtyInput.max = safeMax;
            regularQtyInput.value = 1;
        }
    }

    document.getElementById('borrowSection').style.display = 'block';
    document.getElementById('borrowSection').scrollIntoView({ behavior: 'smooth' });
}

function cancelBorrow() {
    document.getElementById('borrowSection').style.display = 'none';
    document.getElementById('borrowForm').reset();
    document.getElementById('photoPreviewContainer').style.display = 'none';

    const otherContainer = document.getElementById('otherItemContainer');
    const otherName = document.getElementById('otherItemName');
    const otherQty = document.getElementById('otherItemQty');

    if (otherContainer) otherContainer.style.display = 'none';
    if (otherName) otherName.required = false;
    if (otherQty) otherQty.required = false;

    loadSavedUserInfo();
}

async function loadAdminData() {
    const invRes = await fetch('/api/items');
    const items = await invRes.json();
    const invBody = document.getElementById('inventoryTableBody');
    invBody.innerHTML = '';

    items.forEach(i => {
        const qtyDisplay = i.quantity ? ` <small style="color:#666;">(ทั้งหมด ${i.quantity} ชิ้น)</small>` : '';
        invBody.innerHTML += `
            <tr>
                <td><b>${i.name}</b>${qtyDisplay}</td>
                <td>${i.detail || '-'}</td>
                <td style="text-align: center; min-width: 140px;">
                    <button style="background:#ffc107; color:#000; border:none; padding:6px 12px; border-radius:4px; cursor:pointer; margin-right:5px; font-weight:bold;"
                            onclick="editItem(${i.id}, '${i.name.replace(/'/g, "\\'")}', '${(i.detail || '').replace(/'/g, "\\'")}', ${i.quantity || 1})">แก้ไข</button>
                    <button class="btn-del" onclick="deleteItem(${i.id})">ลบ</button>
                </td>
            </tr>
        `;
    });

    const recRes = await fetch('/api/records', { headers: getAuthHeaders() });
    if (recRes.status === 401) {
        logout();
        return;
    }
    const records = await recRes.json();
    const recBody = document.getElementById('recordsTableBody');
    recBody.innerHTML = '';

    records.forEach(r => {
        let badge = 'pending', text = 'กำลังยืม';
        if (r.status === 'returned') { badge = 'returned'; text = 'คืนแล้ว'; }

        const btnReturn = r.status !== 'returned'
            ? `<button class="btn-action" onclick="returnItem(${r.id})">รับคืน</button>`
            : '-';

        recBody.innerHTML += `
            <tr>
                <td><b>${r.fullName}</b><br><small>${r.faculty}</small></td>
                <td>${r.items}</td>
                <td>ยืม: ${r.borrowDate}<br>คืน: ${r.returnDate}</td>
                <td><a href="${r.photoData}" target="_blank"><img src="${r.photoData}" width="60" style="border-radius:4px;"></a></td>
                <td><span class="badge ${badge}">${text}</span></td>
                <td>${btnReturn}</td>
            </tr>
        `;
    });
}

async function editItem(id, oldName, oldDetail, oldQty) {
    const { value: formValues } = await Swal.fire({
        title: 'แก้ไขอุปกรณ์',
        html: `
            <label style="display:block; text-align:left; margin-bottom:5px; font-size:14px;">ชื่ออุปกรณ์</label>
            <input id="edit-name" class="swal2-input" style="margin-top:0; width:80%;" placeholder="ชื่ออุปกรณ์" value="${oldName}">
            <label style="display:block; text-align:left; margin-top:15px; margin-bottom:5px; font-size:14px;">รายละเอียด (เว้นว่างได้)</label>
            <input id="edit-detail" class="swal2-input" style="margin-top:0; width:80%;" placeholder="รายละเอียด" value="${oldDetail}">
            <label style="display:block; text-align:left; margin-top:15px; margin-bottom:5px; font-size:14px;">จำนวนทั้งหมดที่มี</label>
            <input id="edit-qty" type="number" class="swal2-input" style="margin-top:0; width:80%;" placeholder="จำนวน" min="1" value="${oldQty}">
        `,
        showCancelButton: true,
        confirmButtonText: 'บันทึกการแก้ไข',
        preConfirm: () => {
            const name = document.getElementById('edit-name').value;
            const detail = document.getElementById('edit-detail').value;
            const quantity = document.getElementById('edit-qty').value;
            if (!name) { Swal.showValidationMessage('กรุณาใส่ชื่ออุปกรณ์'); return false; }
            return { name, detail, quantity: parseInt(quantity, 10) || 1 };
        }
    });

    if (formValues) {
        const res = await fetch(`/api/inventory/${id}`, {
            method: 'PUT',
            headers: getAuthHeaders(),
            body: JSON.stringify(formValues)
        });
        if (res.ok) {
            Swal.fire('สำเร็จ', 'อัปเดตข้อมูลเรียบร้อย', 'success');
            loadAdminData();
        } else {
            Swal.fire('ข้อผิดพลาด', 'ไม่มีสิทธิ์หรืออัปเดตไม่สำเร็จ', 'error');
        }
    }
}

async function openAddItemModal() {
    const { value: formValues } = await Swal.fire({
        title: 'เพิ่มอุปกรณ์ใหม่',
        html: `
            <input id="swal-name" class="swal2-input" placeholder="ชื่ออุปกรณ์">
            <input id="swal-detail" class="swal2-input" placeholder="รายละเอียด">
            <input id="swal-qty" type="number" class="swal2-input" placeholder="จำนวนทั้งหมด (เช่น 1, 5, 10)" min="1" value="1">
        `,
        showCancelButton: true,
        confirmButtonText: 'บันทึก',
        preConfirm: () => {
            const name = document.getElementById('swal-name').value;
            const detail = document.getElementById('swal-detail').value;
            const quantity = document.getElementById('swal-qty').value;
            if (!name) { Swal.showValidationMessage('ใส่ชื่ออุปกรณ์ด้วยครับ'); return false; }
            return { name, detail, quantity: parseInt(quantity, 10) || 1 };
        }
    });

    if (formValues) {
        const res = await fetch('/api/inventory', {
            method: 'POST',
            headers: getAuthHeaders(),
            body: JSON.stringify(formValues)
        });
        if (res.ok) {
            Swal.fire('สำเร็จ', 'เพิ่มเข้าสู่ระบบแล้ว', 'success');
            loadAdminData();
        } else {
            Swal.fire('ข้อผิดพลาด', 'ไม่มีสิทธิ์หรือเพิ่มข้อมูลไม่สำเร็จ', 'error');
        }
    }
}

async function deleteItem(id) {
    if (confirm('ลบอุปกรณ์นี้หรือไม่?')) {
        const res = await fetch(`/api/inventory/${id}`, {
            method: 'DELETE',
            headers: getAuthHeaders()
        });
        if (res.ok) loadAdminData();
    }
}

async function returnItem(id) {
    const res = await fetch(`/api/return/${id}`, {
        method: 'PUT',
        headers: getAuthHeaders()
    });
    if (res.ok) {
        Swal.fire('สำเร็จ', 'รับคืนแล้ว', 'success');
        loadAdminData();
    }
}

window.logout = function () {
    localStorage.removeItem('tsu_auth');
    window.location.href = 'login.html';
};
