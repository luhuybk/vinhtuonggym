/* Hai việc ở quầy trước đây phải ghi "Chi" giả cho két khớp:

   1. BÁO NHẦM — máy quầy không tự xoá được khoản đã thu. Bấm "báo nhầm" ở
      khoản đó + chọn lý do: khoản rời khỏi két ngay, quản lý thấy thẻ ở màn
      Hôm nay, đồng ý huỷ hoặc trả về chỗ cũ.
   2. KHÔNG THU TIỀN — phòng tóc / phòng tập lấy dùng, tặng khách: hàng trừ
      kho, két không đổi, ghi ai lấy; cuối tháng xem ở Doanh thu.

   Nạp sau gym.js (dùng dong, gioPhut, ngayGio, PT). */

const NHAM_LY = ['Bấm nhầm món / nhầm gói', 'Bấm hai lần', 'Khách đổi ý, đã trả lại tiền', 'Đăng ký thử'];
const NHAM_TT = {pending: '<span class="badge warn">chờ quản lý xem</span>',
                 ok: '<span class="badge">quản lý đã đồng ý</span>',
                 back: '<span class="badge bad">quản lý không đồng ý — đã trả về</span>'};

Object.assign(Views, {

/* Nút nhỏ trong dòng của két. data-at = giờ bán: số id có thể được máy cấp
   lại cho đơn sau, gửi kèm giờ để không bao giờ đụng nhầm đơn. */
nhamNut(r){
  return r.can_void ? `<button class="lienket nhamnut" data-act="nhamMo" data-type="${esc(r.type)}" data-id="${r.id}" data-at="${r.at}">báo nhầm</button>` : '';
},

nhamForm(ten){
  return `<div class="nhamform" id="nhamForm">
    <b>Báo nhầm: ${esc(ten)}</b>
    <div class="slots">${NHAM_LY.map(l => `<button class="slot" data-act="nhamLy">${esc(l)}</button>`).join('')}</div>
    <input id="nhamGhi" class="o" maxlength="200" placeholder="hoặc gõ lý do…" autocomplete="off">
    <p class="dim">Khoản này được bỏ ra khỏi két ngay — khỏi ghi “Chi” bù. Quản lý sẽ xem lại.</p>
    <div class="row" style="gap:8px">
      <button class="btn ghost nho" data-act="nhamThoi">Thôi</button>
      <button class="btn pri nho grow" data-act="nhamGui">Báo nhầm</button>
    </div>
  </div>`;
},

/* Các khoản đã báo nhầm, dưới danh sách két / trong biên bản ca. */
nhamDs(ds, luiDuoc){
  if (!ds || !ds.length) return '';
  const bo = ds.filter(v => v.status !== 'back').length;
  return `<div class="ketmuc nhamds">
    <div class="ketmuchead"><b class="grow">🙋 Đã báo nhầm${bo ? ` <span class="dim">· ${bo} khoản, không tính vào két</span>` : ''}</b></div>
    <div class="list">${ds.map(v => `<div class="item">
      <div class="grow"><b class="${v.status === 'back' ? '' : 'gach'}">${esc(v.what)}</b>
        <div class="dim">${gioPhut(v.at)} · ${esc(v.holder || '')} · ${esc(v.reason)}</div>
        <div style="margin-top:3px">${NHAM_TT[v.status] || ''}</div></div>
      <span class="tienkh ${v.status === 'back' ? '' : 'gach'}">${dong(v.amount)}<i>${PT[v.method] || ''}</i></span>
      ${luiDuoc && v.status === 'pending' ? `<button class="btn ghost nho" data-act="nhamLui" data-id="${v.id}">Lấy lại</button>` : ''}
    </div>`).join('')}</div></div>`;
},

/* Thẻ trên màn Hôm nay của quản lý. */
nhamQl(ds){
  if (!ds || !ds.length) return '';
  return `<div class="card nhamql"><b>🙋 Quầy báo nhầm — ${ds.length} khoản chờ bạn xem</b>
    <div class="dim" style="margin:2px 0 8px">Đã bỏ ra khỏi két. Đúng là nhầm thì bấm “Đồng ý huỷ”; khách có trả tiền thật thì bấm “Trả lại két”.</div>
    ${ds.map(v => `<div class="nhamdong">
      <div class="row" style="gap:8px;align-items:flex-start"><div class="grow"><b>${esc(v.what)}</b>
          <div class="dim">${ngayGio(v.at)} · ${esc(v.holder || 'máy quầy')}${v.closed ? ' · ca ' + esc(v.shift_name || '?') + ' đã chốt' : ''}</div>
          <div class="nhamly">“${esc(v.reason)}”</div></div>
        <span class="tienkh">${dong(v.amount)}<i>${PT[v.method] || ''}</i></span></div>
      <div class="row" style="gap:8px;margin-top:8px;flex-wrap:wrap">
        <button class="btn pri nho" data-act="nhamOk" data-id="${v.id}">Đồng ý huỷ</button>
        <button class="btn ghost nho" data-act="nhamBack" data-id="${v.id}">Không đúng — trả lại két</button>
        ${v.member_id ? `<button class="btn ghost nho" data-act="memOpen" data-id="${v.member_id}">Hồ sơ khách</button>` : ''}
      </div></div>`).join('')}</div>`;
},

/* Ô chọn "ai lấy" trong giỏ hàng. */
mienGio(ai, goiY){
  const quen = goiY.includes(ai);
  return `<div class="nochon mien">
    <div class="dim" style="margin-bottom:6px">Ai lấy? <span>Hàng trừ kho, két không đổi.</span></div>
    <div class="slots">${goiY.map(t => `<button class="slot${t === ai ? ' on' : ''}" data-act="mienAi" data-v="${esc(t)}">${esc(t)}</button>`).join('')}</div>
    <input id="mienKhac" class="o" maxlength="60" style="margin-top:8px" placeholder="người khác: gõ tên…" autocomplete="off" value="${quen ? '' : esc(ai)}">
  </div>`;
},

/* Doanh thu tháng: hàng không thu tiền, gom theo ai lấy. */
mienThang(ds){
  if (!ds || !ds.length) return '';
  const tong = ds.reduce((s, m) => s + m.value, 0);
  return `<h3 class="muc">🎁 Hàng không thu tiền <span class="dim">· trị giá ${dong(tong)}</span></h3>
    <div class="list">${ds.map(m => `<div class="item">
      <div class="grow"><b>${esc(m.to)}</b> <span class="dim">· ${m.n} lần · ${m.qty} món</span>
        <div class="dim">${m.items.map(i => esc(i.name) + ' ×' + i.qty).join(', ')}</div></div>
      <div style="text-align:right"><b>${dong(m.value)}</b>
        <div class="dim">${m.no_cost ? 'theo giá bán' : 'giá vốn ' + dong(m.cost)}</div></div>
    </div>`).join('')}</div>`;
}
});

Object.assign(App, {
  posTo: '',

  /* Ô "người khác" gõ tới đâu nút sáng tới đó, không vẽ lại giỏ (mất con trỏ). */
  noiMien(){
    const o = document.getElementById('mienKhac');
    if (!o) return;
    o.addEventListener('input', () => {
      this.posTo = o.value.trim();
      document.querySelectorAll('[data-act="mienAi"]').forEach(b => b.classList.remove('on'));
      const nut = document.querySelector('[data-act="posSell"]');
      if (nut){ nut.disabled = !this.posTo; nut.textContent = this.nutMien(); }
    });
  },
  nutMien(){ return this.posTo ? `Không thu · ${this.posTo}` : 'Chọn ai lấy hàng'; },

  nhamAct(act, el){
    const id = Number(el.dataset.id);
    const goi = async (lenh, tham, xong) => {
      const tab = this.tab;
      el.disabled = true;
      try{ await API.call(lenh, tham); toast(xong, 'ok'); await this.veLai(tab); }
      catch(e){ el.disabled = false; toast(e.message, 'bad'); }
    };
    const viec = {
      nhamMo: () => {
        const cu = document.getElementById('nhamForm');
        const dongNay = el.closest('.item');
        const dangMo = cu && cu.previousElementSibling === dongNay;
        if (cu) cu.remove();
        if (dangMo) return;
        this.nham = {kind: el.dataset.type, id, at: Number(el.dataset.at)};
        dongNay.insertAdjacentHTML('afterend', Views.nhamForm(dongNay.querySelector('b').textContent));
      },
      nhamThoi: () => { const f = document.getElementById('nhamForm'); if (f) f.remove(); },
      nhamLy: () => {
        document.getElementById('nhamGhi').value = el.textContent;
        document.querySelectorAll('[data-act="nhamLy"]').forEach(b => b.classList.toggle('on', b === el));
      },
      nhamGui: () => {
        const ly = document.getElementById('nhamGhi').value.trim();
        if (!ly) return toast('Chọn hoặc gõ lý do trước', 'warn');
        return goi('void_add', {...this.nham, reason: ly}, 'Đã báo nhầm — két tính lại rồi, quản lý sẽ xem');
      },
      nhamLui:  () => this.hoiLai(el, 'Lấy lại? Bấm lần nữa', 'Lấy lại') && goi('void_decide', {id, undo: 1}, 'Đã lấy lại — khoản này vào két như cũ'),
      nhamOk:   () => this.hoiLai(el, 'Huỷ hẳn? Bấm lần nữa', 'Đồng ý huỷ') && goi('void_decide', {id, ok: 1}, 'Đã huỷ khoản này'),
      nhamBack: () => this.hoiLai(el, 'Trả lại két? Bấm lần nữa', 'Không đúng — trả lại két') && goi('void_decide', {id, ok: 0}, 'Đã trả lại — khoản này tính như bình thường'),
      mienAi:   () => { if (this.gioKhoa()) return; this.posTo = this.posTo === el.dataset.v ? '' : el.dataset.v; this.veGio(); }
    };
    if (!viec[act]) return false;
    viec[act]();
  }
});
