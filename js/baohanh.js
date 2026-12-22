/* Sổ sửa chữa – bảo hành thiết bị (chủ + quản lý).
   Mỗi lần sửa máy ghi lại: máy nào, ngày sửa, ai sửa, sửa / thay gì, chi phí,
   bảo hành bao lâu → tới ngày nào, kèm ảnh hoá đơn / phiếu bảo hành. Để sau
   này bên sửa không nói được "hết bảo hành rồi". Phải nạp SAU gym.js (dùng
   thuNhoAnh, dong). */

const bhDmy = d => d ? d.slice(8, 10) + '/' + d.slice(5, 7) + '/' + d.slice(0, 4) : '';
const bhSoNgay = (tu, toi) => Math.round((new Date(toi + 'T00:00:00') - new Date(tu + 'T00:00:00')) / 86400000);

/* Cộng tháng kiểu bảo hành (giống máy chủ): 11/12/2026 + 12 = 11/12/2027; 31/01 + 1 = 28/02. */
function bhCongThang(d, n){
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || !(n > 0)) return '';
  let [y, m, dd] = d.split('-').map(Number);
  m += n; y += Math.floor((m - 1) / 12); m = (m - 1) % 12 + 1;
  dd = Math.min(dd, new Date(y, m, 0).getDate());
  return `${y}-${String(m).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
}

/* Tình trạng bảo hành tính theo hôm nay. */
function bhTinhTrang(r, homNay){
  if (!r.until) return {cls: 'khong', ngan: 'Không bảo hành', dai: 'Không có bảo hành'};
  const con = bhSoNgay(homNay, r.until);
  if (con < 0) return {cls: 'het', ngan: 'Hết bảo hành', dai: `Đã hết bảo hành từ ${bhDmy(r.until)} (${-con} ngày trước)`};
  const khoang = con > 60 ? `khoảng ${Math.round(con / 30.4)} tháng` : `${con} ngày`;
  return {cls: con <= 30 ? 'sap' : 'con', ngan: con <= 30 ? `Còn ${con} ngày BH` : 'Còn bảo hành',
          dai: `Còn bảo hành tới hết ngày ${bhDmy(r.until)} — còn ${khoang}`};
}

/* Đọc ảnh chọn từ máy / chụp từ điện thoại, thu về ≤1280px JPEG. */
async function bhDocAnh(file){
  const url = URL.createObjectURL(file);
  try{
    const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = url; });
    return thuNhoAnh(img, img.naturalWidth, img.naturalHeight);
  } finally { URL.revokeObjectURL(url); }
}

Object.assign(Views, {

baoHanh(d, loc, q){
  const homNay = d.today;
  const con = d.rows.filter(r => r.until && r.until >= homNay);
  const ds = loc === 'con' ? con : d.rows;
  const tongTien = d.rows.reduce((s, r) => s + r.cost, 0);
  return `<div class="wrap">
    <button class="lui" data-act="tab" data-id="more">‹ Thêm</button>
    <h2>🔧 Sửa chữa · bảo hành</h2>
    <p class="dim" style="margin:2px 0 12px">Ghi lại mỗi lần sửa máy: sửa gì, ai sửa, bảo hành tới ngày nào — kèm ảnh hoá đơn / phiếu bảo hành làm bằng chứng.</p>
    <button class="btn pri" data-act="bhThem">+ Ghi lần sửa mới</button>
    ${d.rows.length ? `<input id="bhTim" class="sttim" type="search" placeholder="🔍 Tìm máy, bên sửa, nội dung…" autocomplete="off" value="${esc(q || '')}" style="margin-top:12px">
    <div class="chips" style="margin-top:10px">
      <button class="chip${loc === 'con' ? ' on' : ''}" data-act="bhLoc" data-id="con">Còn bảo hành · ${con.length}</button>
      <button class="chip${loc !== 'con' ? ' on' : ''}" data-act="bhLoc" data-id="tat">Tất cả · ${d.rows.length}</button>
    </div>` : ''}
    <div class="list" style="margin-top:10px">
      ${ds.map(r => { const t = bhTinhTrang(r, homNay); return `<button class="item bhdong" data-act="bhXem" data-id="${r.id}"
          data-tim=" ${esc(timChu(r.device + ' ' + r.vendor + ' ' + r.work + ' ' + r.note))} ">
        <div class="grow">
          <div class="row" style="gap:6px;flex-wrap:wrap"><b>${esc(r.device)}</b><span class="bhtag ${t.cls}">${t.ngan}</span></div>
          <div class="dim" style="margin-top:3px">Sửa ${bhDmy(r.fix_date)}${r.vendor ? ' · ' + esc(r.vendor) : ''}${r.cost ? ' · ' + dong(r.cost) : ''}${r.photos ? ' · 📷 ' + r.photos : ''}</div>
          ${r.until ? `<div class="dim">Bảo hành ${r.months ? r.months + ' tháng, ' : ''}tới ${bhDmy(r.until)}</div>` : ''}
        </div><span class="dim">›</span></button>`; }).join('')}
      <div class="item sttrong" id="bhTrong" hidden><span class="muted">Không thấy lần sửa nào khớp.</span></div>
      ${!d.rows.length ? '<div class="card trong"><p class="muted" style="margin:0">Chưa ghi lần sửa nào. Lần tới sửa máy, ghi lại ngay ở đây — chụp luôn hoá đơn / phiếu bảo hành.</p></div>'
        : !ds.length ? '<div class="card trong"><p class="muted" style="margin:0">Không có máy nào đang còn bảo hành. Bấm “Tất cả” để xem các lần sửa cũ.</p></div>' : ''}
    </div>
    ${tongTien ? `<p class="dim" style="margin-top:12px">Tổng chi sửa chữa đã ghi: <b>${dong(tongTien)}</b> · ${d.rows.length} lần</p>` : ''}
  </div>`;
},

baoHanhXem(d, khac, laChu){
  const r = d.row, t = bhTinhTrang(r, d.today);
  const dong2 = (nhan, gt) => gt ? `<div class="bhtruong"><span>${nhan}</span><div>${gt}</div></div>` : '';
  const gio = ts => { const x = new Date(ts * 1000); const p = n => String(n).padStart(2, '0'); return `${p(x.getHours())}:${p(x.getMinutes())} ${p(x.getDate())}/${p(x.getMonth() + 1)}/${x.getFullYear()}`; };
  return `<div class="wrap">
    <button class="lui" data-act="tab" data-id="baoHanh">‹ Sửa chữa · bảo hành</button>
    <h2>${esc(r.device)}</h2>
    <div class="bhhop ${t.cls}"><b>${t.ngan.toUpperCase()}</b><div>${t.dai}</div></div>
    <div class="card">
      ${dong2('Ngày sửa', bhDmy(r.fix_date))}
      ${dong2('Bảo hành', r.until ? `${r.months ? r.months + ' tháng — ' : ''}tới hết ngày <b>${bhDmy(r.until)}</b>` : 'Không')}
      ${dong2('Bên sửa', esc(r.vendor))}
      ${dong2('Điện thoại', r.phone ? `<a href="tel:${esc(r.phone.replace(/[^\d+]/g, ''))}">${esc(r.phone)}</a>` : '')}
      ${dong2('Chi phí', r.cost ? dong(r.cost) : '')}
      ${dong2('Đã sửa / thay', r.work ? `<div class="bhchu">${dsHtml(r.work)}</div>` : '')}
      ${dong2('Ghi chú', r.note ? `<div class="bhchu">${dsHtml(r.note)}</div>` : '')}
    </div>

    <h3 class="muc">Ảnh hoá đơn · phiếu bảo hành · máy</h3>
    <div class="bhanhs">${d.photos.map(p => `<figure class="bhanh">
        <img src="${p.photo}" alt="Ảnh sửa chữa" data-act="bhAnhTo">
        <figcaption class="dim">${gio(p.at)}${p.name ? ' · ' + esc(p.name) : ''}
          ${p.can_del ? `<button class="stmv" data-act="bhAnhXoa" data-id="${p.id}" title="Xoá ảnh" style="color:var(--bad)">✕</button>` : ''}</figcaption>
      </figure>`).join('') || '<p class="dim" style="margin:0">Chưa có ảnh. Nên chụp hoá đơn / phiếu bảo hành có ngày và chữ ký bên sửa.</p>'}</div>
    <label class="btn nho" style="margin-top:10px;display:inline-flex">📷 Thêm ảnh
      <input type="file" id="bhAnhThem" accept="image/*" multiple hidden></label>

    <div class="row" style="gap:8px;flex-wrap:wrap;margin-top:16px">
      <button class="btn pri nho" data-act="bhSua" data-id="${r.id}">✎ Sửa nội dung</button>
      <button class="btn ghost nho" data-act="bhChep" data-id="${r.id}">📋 Chép thông tin gửi bên sửa</button>
    </div>
    <p class="dim" style="margin-top:12px">Ghi lúc ${gio(r.created_at)}${r.created_name ? ' bởi ' + esc(r.created_name) : ''}${
      r.updated_at > r.created_at + 60 ? ` · sửa lần cuối ${gio(r.updated_at)}${r.updated_name ? ' bởi ' + esc(r.updated_name) : ''}` : ''}</p>

    ${khac.length ? `<h3 class="muc">Các lần sửa khác của máy này</h3>
      <div class="list">${khac.map(k => { const tk = bhTinhTrang(k, d.today); return `<button class="item" data-act="bhXem" data-id="${k.id}" style="width:100%;text-align:left">
        <div class="grow"><b>${bhDmy(k.fix_date)}</b> <span class="bhtag ${tk.cls}">${tk.ngan}</span>
          <div class="dim">${esc((k.work || '').split('\n')[0].trim().slice(0, 80))}${k.vendor ? ' · ' + esc(k.vendor) : ''}</div></div><span class="dim">›</span></button>`; }).join('')}</div>` : ''}

    ${laChu ? `<button class="btn ghost nho" data-act="bhXoa" data-id="${r.id}" style="margin-top:18px;color:var(--bad)">Xoá hẳn lần sửa này</button>` : ''}
  </div>`;
},

baoHanhEdit(e, dsMay, cho){
  const moi = !e.id;
  const homNay = ngayVN(new Date());
  const ngay = e.fix_date || homNay;
  const thang = e.id ? e.months : 12;
  const han = e.id ? e.until : bhCongThang(ngay, thang);
  return `<div class="wrap">
    <button class="lui" data-act="${moi ? 'tab' : 'bhXem'}" data-id="${moi ? 'baoHanh' : e.id}">‹ ${moi ? 'Sửa chữa · bảo hành' : 'Quay lại'}</button>
    <h2 style="margin-bottom:12px">${moi ? 'Ghi lần sửa mới' : 'Sửa nội dung'}</h2>
    <input type="hidden" id="bhId" value="${e.id || 0}">
    <div class="field"><label>Thiết bị</label>
      <input id="bhMay" value="${esc(e.device || '')}" maxlength="120" list="bhMayDs" placeholder="ví dụ: Máy chạy bộ số 2" autocomplete="off">
      <datalist id="bhMayDs">${dsMay.map(m => `<option value="${esc(m)}">`).join('')}</datalist></div>
    <div class="row" style="gap:10px;flex-wrap:wrap">
      <div class="field" style="flex:1;min-width:150px"><label>Ngày sửa</label>
        <input id="bhNgay" type="date" value="${esc(ngay)}" max="${homNay}"></div>
      <div class="field" style="flex:1;min-width:150px"><label>Chi phí (đồng)</label>
        <input id="bhTien" inputmode="numeric" value="${e.cost ? e.cost.toLocaleString('vi-VN') : ''}" placeholder="0" autocomplete="off"></div>
    </div>
    <div class="field"><label>Bảo hành</label>
      <div class="chips" id="bhThangNhanh">${[0, 3, 6, 12, 24].map(n => `<button type="button" class="chip${thang === n ? ' on' : ''}" data-thang="${n}">${n ? n + ' tháng' : 'Không'}</button>`).join('')}</div>
      <div class="row" style="gap:10px;flex-wrap:wrap;margin-top:8px">
        <div style="flex:1;min-width:120px"><div class="dim">Số tháng</div><input id="bhThang" type="number" min="0" max="120" value="${thang || 0}"></div>
        <div style="flex:1;min-width:150px"><div class="dim">Hết bảo hành ngày</div><input id="bhHan" type="date" value="${esc(han || '')}"></div>
      </div>
      <div class="dim" style="margin-top:4px">Đổi ngày sửa / số tháng thì ngày hết tự tính lại. Phiếu ghi ngày khác thì sửa thẳng ô ngày hết.</div></div>
    <div class="row" style="gap:10px;flex-wrap:wrap">
      <div class="field" style="flex:2;min-width:180px"><label>Bên sửa / thợ</label>
        <input id="bhBen" value="${esc(e.vendor || '')}" maxlength="120" placeholder="tên cửa hàng hoặc thợ" autocomplete="off"></div>
      <div class="field" style="flex:1;min-width:140px"><label>Điện thoại</label>
        <input id="bhSdt" type="tel" value="${esc(e.phone || '')}" maxlength="30" autocomplete="off"></div>
    </div>
    <div class="field"><label>Đã sửa / thay những gì</label>
      <textarea id="bhViec" class="stta" rows="5" maxlength="4000" data-ds placeholder="Gõ “- ” đầu dòng để liệt kê từng món, ví dụ:&#10;  • Thay dây curoa&#10;  • Thay bo mạch điều khiển">${esc(e.work || '')}</textarea>
      ${dsThanh('bhViec')}</div>
    <div class="field"><label>Ghi chú (không bắt buộc)</label>
      <textarea id="bhGhiChu" class="stta" rows="3" maxlength="4000" data-ds placeholder="điều kiện bảo hành, linh kiện không bảo hành, số phiếu…">${esc(e.note || '')}</textarea></div>
    <div class="field"><label>Ảnh hoá đơn / phiếu bảo hành ${moi ? '' : '(thêm mới)'}</label>
      <div class="bhanhs nho" id="bhChoAnh">${cho.map((a, i) => `<figure class="bhanh"><img src="${a}" alt=""><figcaption>
        <button type="button" class="stmv" data-act="bhChoXoa" data-id="${i}" style="color:var(--bad)">✕</button></figcaption></figure>`).join('')}</div>
      <label class="btn nho" style="margin-top:6px;display:inline-flex">📷 Chụp / chọn ảnh
        <input type="file" id="bhChoChon" accept="image/*" multiple hidden></label>
      ${moi ? '' : '<div class="dim" style="margin-top:4px">Ảnh đã lưu xem / xoá ở màn chi tiết.</div>'}</div>
    <button class="btn pri" data-act="bhLuu">${moi ? 'Lưu vào sổ' : 'Lưu'}</button>
  </div>`;
},

});

Object.assign(App, {
  bhLoc: 'con',
  bhQ: '',
  bhCho: [],

  async renderBaoHanh(view){
    if (!API.isManager()){ this.tab = 'more'; return this._render(); }
    if (this.tab === 'baoHanh'){
      this.data.bh = await API.call('repair_list');
      if (!this.data.bh.rows.some(r => r.until && r.until >= this.data.bh.today) && this.bhLoc === 'con' && !this.bhLocChon) this.bhLoc = 'tat';
      view.innerHTML = Views.baoHanh(this.data.bh, this.bhLoc, this.bhQ);
      const tim = document.getElementById('bhTim');
      if (tim){
        const loc = () => {
          this.bhQ = tim.value;
          const q = timChu(tim.value).split(' ').filter(Boolean);
          let thay = 0;
          document.querySelectorAll('.bhdong').forEach(b => { const k = q.every(t => b.dataset.tim.includes(t)); b.hidden = !k; if (k) thay++; });
          document.getElementById('bhTrong').hidden = thay > 0 || !q.length;
        };
        tim.addEventListener('input', loc);
        if (this.bhQ) loc();
      }
      return;
    }
    if (this.tab === 'baoHanhXem'){
      const d = await API.call('repair_get', {id: this.bhId});
      const ds = (this.data.bh && this.data.bh.rows) || (await API.call('repair_list')).rows;
      const khac = ds.filter(k => k.id !== d.row.id && k.device.trim().toLowerCase() === d.row.device.trim().toLowerCase());
      this.data.bhXem = d;
      view.innerHTML = Views.baoHanhXem(d, khac, API.user.role === 'owner');
      const f = document.getElementById('bhAnhThem');
      f.addEventListener('change', async () => {
        const files = [...f.files]; f.value = '';
        if (!files.length) return;
        toast(`Đang tải ${files.length} ảnh…`);
        try{
          for (const x of files) await API.call('repair_photo_add', {id: this.bhId, photo: await bhDocAnh(x)});
          toast('Đã thêm ảnh', 'ok');
        }catch(e){ toast(e.message, 'bad'); }
        this.render();
      });
      return;
    }
    /* baoHanhEdit */
    const dsMay = [...new Set(((this.data.bh && this.data.bh.rows) || []).map(r => r.device))];
    view.innerHTML = Views.baoHanhEdit(this.bhSua || {}, dsMay, this.bhCho);
    this.wireBaoHanhEdit();
  },

  wireBaoHanhEdit(){
    const g = k => document.getElementById(k);
    const tinh = () => { g('bhHan').value = bhCongThang(g('bhNgay').value, Number(g('bhThang').value)); };
    const chipOn = () => document.querySelectorAll('#bhThangNhanh .chip').forEach(c => c.classList.toggle('on', Number(c.dataset.thang) === Number(g('bhThang').value)));
    g('bhNgay').addEventListener('change', tinh);
    g('bhThang').addEventListener('input', () => { tinh(); chipOn(); });
    g('bhThangNhanh').addEventListener('click', e => {
      const c = e.target.closest('[data-thang]'); if (!c) return;
      g('bhThang').value = c.dataset.thang; tinh(); chipOn();
    });
    g('bhTien').addEventListener('input', () => {
      const n = Number(g('bhTien').value.replace(/\D/g, ''));
      g('bhTien').value = n ? n.toLocaleString('vi-VN') : '';
    });
    const f = g('bhChoChon');
    f.addEventListener('change', async () => {
      const files = [...f.files]; f.value = '';
      try{ for (const x of files) this.bhCho.push(await bhDocAnh(x)); }
      catch(e){ toast('Có ảnh không đọc được — chụp lại thử.', 'bad'); }
      this.veChoAnh();
    });
  },

  veChoAnh(){
    const box = document.getElementById('bhChoAnh');
    if (box) box.innerHTML = this.bhCho.map((a, i) => `<figure class="bhanh"><img src="${a}" alt=""><figcaption>
      <button type="button" class="stmv" data-act="bhChoXoa" data-id="${i}" style="color:var(--bad)">✕</button></figcaption></figure>`).join('');
  },

  bhAct(act, el){
    const id = Number(el.dataset.id);
    switch (act){
      case 'bhLoc':  this.bhLoc = el.dataset.id; this.bhLocChon = true; return this.render();
      case 'bhXem':  this.bhId = id; return this.go('baoHanhXem');
      case 'bhThem': this.bhSua = {}; this.bhCho = []; return this.go('baoHanhEdit');
      case 'bhSua':  this.bhSua = (this.data.bhXem || {}).row || {}; this.bhCho = []; return this.go('baoHanhEdit');
      case 'bhAnhTo': return el.closest('.bhanh').classList.toggle('to');
      case 'bhChoXoa': this.bhCho.splice(id, 1); return this.veChoAnh();
      case 'bhAnhXoa':
        if (!this.hoiLai(el, 'Xoá?', '✕')) return;
        return (async () => { try{ await API.call('repair_photo_del', {id}); this.render(); }catch(e){ toast(e.message, 'bad'); } })();
      case 'bhXoa':
        if (!this.hoiLai(el, 'Xoá hẳn cả ảnh? Bấm lần nữa', 'Xoá hẳn lần sửa này')) return;
        return (async () => { try{ await API.call('repair_del', {id}); toast('Đã xoá', 'ok'); this.go('baoHanh'); }catch(e){ toast(e.message, 'bad'); } })();
      case 'bhChep': {
        const r = (this.data.bhXem || {}).row; if (!r) return;
        const viec = (r.work || '').split('\n').map(x => x.trim()).filter(Boolean).join('; ');
        const chu = `${r.device}: sửa ngày ${bhDmy(r.fix_date)}${r.vendor ? ' tại ' + r.vendor : ''}`
          + (r.until ? `, bảo hành ${r.months ? r.months + ' tháng ' : ''}tới hết ngày ${bhDmy(r.until)}` : ', không bảo hành')
          + (viec ? `. Nội dung: ${viec}` : '') + (r.cost ? `. Chi phí: ${dong(r.cost)}` : '') + '.';
        const xong = () => toast('Đã chép — dán vào Zalo gửi bên sửa', 'ok');
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(chu).then(xong, () => toast(chu));
        else toast(chu);
        return;
      }
      case 'bhLuu': {
        const g = k => document.getElementById(k);
        const data = {id: Number(g('bhId').value) || undefined, device: g('bhMay').value.trim(), fix_date: g('bhNgay').value,
          cost: Number(g('bhTien').value.replace(/\D/g, '')) || 0, months: Number(g('bhThang').value) || 0, until: g('bhHan').value,
          vendor: g('bhBen').value.trim(), phone: g('bhSdt').value.trim(),
          work: g('bhViec').value.replace(/\s+$/, ''), note: g('bhGhiChu').value.replace(/\s+$/, '')};
        if (!data.device) return toast('Ghi tên thiết bị đã sửa.', 'bad');
        if (!data.fix_date) return toast('Chọn ngày sửa.', 'bad');
        el.disabled = true;
        return (async () => {
          try{
            const r = await API.call('repair_save', data);
            let loi = 0;
            for (const a of this.bhCho){ try{ await API.call('repair_photo_add', {id: r.id, photo: a}); }catch(e){ loi++; } }
            this.bhCho = [];
            toast(loi ? `Đã lưu — ${loi} ảnh chưa tải được, thêm lại ở màn chi tiết` : 'Đã lưu vào sổ', loi ? 'warn' : 'ok');
            this.bhId = r.id; this.data.bh = null; this.go('baoHanhXem');
          }catch(e){ el.disabled = false; toast(e.message, 'bad'); }
        })();
      }
    }
    return false;
  },
});
