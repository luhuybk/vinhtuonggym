/* Việc ngoài luồng (vô lược nước hoa, gấp mặt nạ…) — chủ / quản lý.
   Mỗi ngày chọn người → sản phẩm → mốc đạt được. Mốc cho ra số tiền cộng
   thêm MỖI GIỜ; nhân với tổng giờ công hôm đó của người ấy. Tiền tự vào
   bảng lương tháng (dòng "Việc ngoài luồng"). Nạp sau gym.js (dùng dong). */

const nlSo = n => (Math.round((n || 0) * 10) / 10).toLocaleString('vi-VN');
const nlMoc = (p, t) => `${t.n} ${esc(p.unit)}${p.per && p.sub_unit ? ` (${(t.n * p.per).toLocaleString('vi-VN')} ${esc(p.sub_unit)})` : ''}`;

Object.assign(Views, {

ngoaiLuong(d, c){
  const sps = d.products.filter(p => p.active);
  const sp = sps.find(p => p.id === c.sp) || sps[0];
  const nv = d.staff.find(e => e.id === c.nv);
  const moc = sp && sp.tiers.find(t => t.n === c.moc);
  const coCong = d.staff.filter(e => e.hours > 0 || e.open > 0);
  const khac = d.staff.filter(e => !(e.hours > 0 || e.open > 0));
  const gioNv = nv ? nv.hours : 0;
  const hom = d.date === d.today;
  const thu = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'][new Date(d.date + 'T00:00:00').getDay()];

  const chipNv = e => `<button class="chip${c.nv === e.id ? ' on' : ''}" data-act="nlNv" data-id="${e.id}">${esc(e.name)}${
    e.hours || e.open ? ` <span class="dim">· ${nlSo(e.hours)}g${e.open ? ' + đang làm' : ''}</span>` : ''}${e.training ? ' <span class="badge dt">đào tạo</span>' : ''}</button>`;

  const daGhi = nv && sp && d.jobs.find(j => j.employee_id === nv.id && j.product_id === sp.id);
  const xem = nv && moc ? `<div class="nlxem">${daGhi ? `<div class="nlcanh">Ngày này đã ghi mốc ${daGhi.tier_n} ${esc(daGhi.unit)} — ghi lần nữa sẽ THAY mốc cũ.</div>` : ''}
      <b>${esc(nv.name)}</b> · ${esc(sp.name)} đạt mốc <b>${nlMoc(sp, moc)}</b><br>
      +${nlSo(moc.k)}k/giờ × ${nlSo(gioNv)} giờ = <b class="nltien">${dong(Math.round(moc.k * gioNv * 10) * 100)}</b>
      ${nv.open ? `<div class="dim">Đang trong ca — tiền tính theo giờ công khi chấm ra (hiện đã xong ${nlSo(gioNv)} giờ, ca đang làm thêm ${nlSo(nv.open)} giờ).</div>`
        : !gioNv ? '<div class="nlcanh">Ngày này người này chưa có giờ công nào — ghi vẫn được, tiền sẽ tính khi có chấm công ngày này.</div>' : ''}
    </div>` : '';

  return `<div class="wrap">
    <button class="lui" data-act="tab" data-id="more">‹ Thêm</button>
    <h2>🧴 Việc ngoài luồng</h2>
    <p class="dim" style="margin:2px 0 12px">Chọn người → sản phẩm → mốc đạt được trong ngày. Mốc cho ra tiền cộng thêm <b>mỗi giờ</b>, nhân với tổng giờ công hôm đó; tự vào bảng lương tháng.</p>

    <div class="row nlngay">
      <button class="btn ghost nho" data-act="nlNgay" data-d="-1">‹</button>
      <input type="date" id="nlNgay" value="${d.date}" max="${d.today}">
      <button class="btn ghost nho" data-act="nlNgay" data-d="1"${hom ? ' disabled' : ''}>›</button>
      <span class="dim">${thu}${hom ? ' · hôm nay' : ''}</span>
    </div>

    ${sps.length ? `<div class="card">
      <div class="nlbuoc">1 · Nhân viên</div>
      <div class="chips">${coCong.map(chipNv).join('') || '<span class="dim">Chưa ai chấm công ngày này.</span>'}</div>
      ${khac.length ? `<details class="nlkhac"${nv && !coCong.includes(nv) ? ' open' : ''}><summary class="dim">người khác (không có chấm công ngày này)</summary>
        <div class="chips" style="margin-top:6px">${khac.map(chipNv).join('')}</div></details>` : ''}

      <div class="nlbuoc">2 · Sản phẩm</div>
      <div class="chips">${sps.map(p => `<button class="chip${sp && sp.id === p.id ? ' on' : ''}" data-act="nlSp" data-id="${p.id}">${esc(p.name)}</button>`).join('')}</div>

      ${sp ? `<div class="nlbuoc">3 · Mốc đạt được</div>
      <div class="nlmocs">${sp.tiers.map(t => `<button class="nlmoc${c.moc === t.n ? ' on' : ''}" data-act="nlMoc" data-id="${t.n}">
          <span>${nlMoc(sp, t)}</span><b>+${nlSo(t.k)}k/giờ</b></button>`).join('')}</div>
      <div class="row" style="gap:8px;margin-top:8px;align-items:center">
        <input id="nlLam" inputmode="numeric" placeholder="số ${esc(sp.unit)} làm được (không bắt buộc)" value="${c.lam || ''}" style="flex:1;min-width:0">
      </div>
      <div class="dim" style="margin-top:4px">Gõ số làm được thì app tự chọn mốc cao nhất đã đạt.</div>` : ''}

      ${xem}
      <button class="btn pri" data-act="nlLuu" style="margin-top:12px"${nv && moc ? '' : ' disabled'}>Ghi cho ngày ${ngayDMY(d.date)}</button>
    </div>` : '<div class="card trong"><p class="muted" style="margin:0">Chưa có sản phẩm nào đang dùng — thêm ở “Sản phẩm & mốc” bên dưới.</p></div>'}

    <h3 class="muc">Đã ghi ngày ${ngayDMY(d.date)}</h3>
    <div class="list">${d.jobs.map(j => `<div class="item">
        <div class="grow"><b>${esc(j.name)}</b> · ${esc(j.product)} mốc ${j.tier_n} ${esc(j.unit)}
          <div class="dim">+${nlSo(j.rate)}k/giờ × ${nlSo(j.hours)} giờ${j.done ? ` · làm được ${j.done.toLocaleString('vi-VN')} ${esc(j.unit)}` : ''}</div></div>
        <b class="nltien">${dong(j.amount * 1000)}</b>
        <button class="stmv" data-act="nlXoa" data-id="${j.id}" title="Xoá" style="color:var(--bad)">✕</button></div>`).join('')
      || '<div class="item"><span class="muted">Chưa ghi gì cho ngày này.</span></div>'}</div>

    <h3 class="muc">Cộng dồn tháng ${Number(d.month.slice(5))}/${d.month.slice(0, 4)}</h3>
    <div class="list">${d.month_sum.map(m => `<div class="item">
        <div class="grow"><b>${esc(m.name)}</b><div class="dim">${m.days} ngày · ${nlSo(m.hours)} giờ có cộng thêm</div></div>
        <b class="nltien">${dong(m.amount * 1000)}</b></div>`).join('')
      || '<div class="item"><span class="muted">Tháng này chưa ghi ai.</span></div>'}</div>
    <p class="dim" style="margin-top:6px">Tiền tính theo giờ công đã chấm ra; sửa giờ công thì tiền tự tính lại. Bảng lương hiện thành dòng “Việc ngoài luồng”.</p>

    <details class="card nlcai"${d.products.length ? '' : ' open'}>
      <summary><b>⚙ Sản phẩm & mốc</b> <span class="dim">— thêm mặt nạ, sản phẩm khác…</span></summary>
      ${d.products.map(p => Views.nlSpForm(p)).join('')}
      ${Views.nlSpForm({id: 0, name: '', unit: 'bịch', sub_unit: '', per: 0, tiers: [{n: '', k: ''}], active: 1})}
      <p class="dim" style="margin:8px 0 0">Đổi mốc chỉ áp cho lần ghi sau — ngày đã ghi giữ đúng mức lúc ghi.</p>
    </details>
  </div>`;
},

nlSpForm(p){
  const moi = !p.id;
  return `<div class="nlsp${p.active ? '' : ' an'}" data-sp="${p.id}">
    <div class="nlbuoc">${moi ? '+ Sản phẩm mới' : esc(p.name) + (p.active ? '' : ' <span class="badge">đang ẩn</span>')}</div>
    <div class="row" style="gap:8px;flex-wrap:wrap">
      <input class="nlTen" value="${esc(p.name)}" placeholder="tên, ví dụ: Gấp mặt nạ" maxlength="60" style="flex:2;min-width:160px">
      <input class="nlDv" value="${esc(p.unit)}" placeholder="đơn vị (bịch)" maxlength="20" style="width:90px">
    </div>
    <div class="row dim" style="gap:6px;align-items:center;margin-top:6px;flex-wrap:wrap">1 ${esc(p.unit || 'đơn vị')} =
      <input class="nlPer" inputmode="numeric" value="${p.per || ''}" placeholder="12" style="width:64px">
      <input class="nlDvn" value="${esc(p.sub_unit)}" placeholder="lược" maxlength="20" style="width:90px"> <span>(không bắt buộc)</span></div>
    <div class="nlbang">${(p.tiers.length ? p.tiers : [{n: '', k: ''}]).map(t => `<div class="row nlmocdong">
        <input class="nlN" inputmode="numeric" value="${t.n}" placeholder="số ${esc(p.unit || 'đơn vị')}"><span class="dim">→ +</span>
        <input class="nlK" inputmode="decimal" value="${t.k}" placeholder="k"><span class="dim">k/giờ</span>
        <button type="button" class="stmv" data-act="nlMocXoa" title="Bỏ mốc">✕</button></div>`).join('')}</div>
    <div class="row" style="gap:8px;margin-top:8px;flex-wrap:wrap">
      <button type="button" class="btn ghost nho" data-act="nlMocThem">+ mốc</button>
      <button class="btn pri nho" data-act="nlSpLuu" data-id="${p.id}">${moi ? 'Thêm sản phẩm' : 'Lưu'}</button>
      ${moi ? '' : `<button class="btn ghost nho" data-act="nlSpAn" data-id="${p.id}">${p.active ? 'Ẩn (thôi làm)' : 'Dùng lại'}</button>`}
    </div></div>`;
},

});

Object.assign(App, {
  nl: {ngay: null, nv: 0, sp: 0, moc: 0, lam: ''},

  async renderNgoaiLuong(view){
    if (!API.isManager()){ this.tab = 'more'; return this._render(); }
    const c = this.nl;
    const d = await API.call('side_list', c.ngay ? {date: c.ngay} : {});
    this.data.nl = d; c.ngay = d.date;
    const sps = d.products.filter(p => p.active);
    if (!sps.some(p => p.id === c.sp)) { c.sp = sps.length ? sps[0].id : 0; c.moc = 0; }
    view.innerHTML = Views.ngoaiLuong(d, c);
    const ngay = document.getElementById('nlNgay');
    ngay.addEventListener('change', () => { if (ngay.value){ c.ngay = ngay.value; c.nv = 0; c.moc = 0; c.lam = ''; this.render(); } });
    const lam = document.getElementById('nlLam');
    if (lam) lam.addEventListener('change', () => {
      const n = Number(lam.value.replace(/\D/g, '')) || 0;
      c.lam = n || '';
      const sp = sps.find(p => p.id === c.sp);
      if (n && sp){
        const dat = sp.tiers.filter(t => t.n <= n).pop();
        c.moc = dat ? dat.n : 0;
        if (!dat) toast(`Chưa đạt mốc thấp nhất (${sp.tiers[0].n} ${sp.unit}) — không có cộng thêm.`, 'warn');
      }
      this.render();
    });
  },

  nlAct(act, el){
    const c = this.nl, d = this.data.nl || {};
    const id = Number(el.dataset.id);
    const tai = fn => (async () => { try{ await fn(); }catch(e){ el.disabled = false; toast(e.message, 'bad'); } })();
    switch (act){
      case 'nlNgay': {
        const x = new Date((c.ngay || d.today) + 'T00:00:00');
        x.setDate(x.getDate() + Number(el.dataset.d));
        const moi = ngayVN(x);
        if (moi > d.today) return;
        c.ngay = moi; c.nv = 0; c.moc = 0; c.lam = '';
        return this.render();
      }
      case 'nlHomNay': Object.assign(c, {ngay: null, nv: 0, moc: 0, lam: ''}); return this.go('ngoaiLuong');
      case 'nlNv':  c.nv = id; return this.render();
      case 'nlSp':  if (c.sp !== id){ c.sp = id; c.moc = 0; c.lam = ''; } return this.render();
      case 'nlMoc': c.moc = id; return this.render();
      case 'nlLuu':
        el.disabled = true;
        return tai(async () => {
          await API.call('side_save', {date: c.ngay, employee_id: c.nv, product_id: c.sp, tier_n: c.moc, done: Number(c.lam) || 0});
          toast('Đã ghi', 'ok'); c.nv = 0; c.moc = 0; c.lam = ''; await this.render();
        });
      case 'nlXoa':
        if (!this.hoiLai(el, 'Xoá?', '✕')) return;
        return tai(async () => { await API.call('side_del', {id}); await this.render(); });
      case 'nlMocThem': {
        const bang = el.closest('.nlsp').querySelector('.nlbang');
        const mau = bang.querySelector('.nlmocdong');
        const moi = mau.cloneNode(true);
        moi.querySelectorAll('input').forEach(i => { i.value = ''; });
        bang.appendChild(moi);
        moi.querySelector('.nlN').focus();
        return;
      }
      case 'nlMocXoa': {
        const bang = el.closest('.nlbang');
        if (bang.querySelectorAll('.nlmocdong').length > 1) el.closest('.nlmocdong').remove();
        else el.closest('.nlmocdong').querySelectorAll('input').forEach(i => { i.value = ''; });
        return;
      }
      case 'nlSpLuu': case 'nlSpAn': {
        const k = el.closest('.nlsp');
        const cu = (d.products || []).find(p => p.id === id);
        const q = s => k.querySelector(s).value.trim();
        const tiers = [...k.querySelectorAll('.nlmocdong')].map(r => ({n: Number(r.querySelector('.nlN').value.replace(/\D/g, '')),
          k: doiK(r.querySelector('.nlK').value)})).filter(t => t.n > 0 && t.k > 0);
        const data = {id: id || undefined, name: q('.nlTen'), unit: q('.nlDv'), sub_unit: q('.nlDvn'), per: Number(q('.nlPer')) || 0, tiers,
          active: act === 'nlSpAn' ? (cu && cu.active ? 0 : 1) : (cu ? cu.active : 1)};
        if (act === 'nlSpAn' && cu) Object.assign(data, {name: cu.name, unit: cu.unit, sub_unit: cu.sub_unit, per: cu.per, tiers: cu.tiers});
        if (!data.name) return toast('Chưa có tên sản phẩm.', 'bad');
        if (!data.tiers.length) return toast('Cần ít nhất một mốc: số lượng và số k cộng mỗi giờ.', 'bad');
        el.disabled = true;
        return tai(async () => { await API.call('side_product_save', data); toast('Đã lưu', 'ok'); await this.render(); });
      }
    }
    return false;
  },
});
