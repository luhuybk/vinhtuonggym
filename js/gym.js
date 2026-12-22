/* ============================================================
   gym.js — Hội viên, Quầy bán hàng, Giao ca (nhận ca / chốt ca), và các
   mục quản lý đi kèm (hàng hoá, gói tập & dịch vụ, doanh thu, bộ phận).

   File này gắn thêm màn hình vào Views và thêm việc vào App, chứ không
   sửa luồng cũ: app.js gọi App.renderGym() cho tab nào nó không biết,
   App.gymClick() cho nút nào nó không biết. Phải nạp SAU app.js.
   ============================================================ */

/* ---------------- tiền & ngày ---------------- */

const dong = n => Math.round(n || 0).toLocaleString('vi-VN') + 'đ';

/* Trên nút bán hàng: "15k" gọn hơn "15.000đ" mà ai cũng hiểu. */
const tienK = n => {
  n = n || 0;
  /* Từ một triệu trở lên đọc theo triệu: "1,19tr" chứ không "1.190k". */
  if (Math.abs(n) >= 1e6) return (n / 1e6).toLocaleString('vi-VN', {maximumFractionDigits: 2}) + 'tr';
  return n % 1000 === 0 ? (n / 1000).toLocaleString('vi-VN') + 'k' : dong(n);
};

/* Đọc số tiền người ta gõ. Ở quầy ai cũng gõ tắt: "265" là 265 nghìn, "15k"
   là 15 nghìn, "1,5tr" là một triệu rưỡi. Không có món gì ở phòng gym giá
   dưới một nghìn đồng, nên số dưới 1000 chắc chắn là đang gõ theo nghìn. */
const doiTien = v => {
  const t = String(v == null ? '' : v).toLowerCase().replace(/[\sđ₫]|vnd/g, '');
  if (!t) return 0;
  /* "1.250" là một nghìn hai trăm rưỡi, "1,5" / "1.5" là một rưỡi. */
  const so = s => Number(/^\d{1,3}([.,]\d{3})+$/.test(s) ? s.replace(/[.,]/g, '') : s.replace(',', '.')) || 0;
  /* "2tr", "1,5 triệu", và kiểu nói miệng: "1tr2" = 1.200.000, "1tr250" =
     1.250.000, "1tr50k" = 1.050.000, "1tr rưỡi" = 1.500.000. Trước đây
     "1tr5" đọc thành 15.000đ. */
  let m = /^(\d+(?:[.,]\d+)?)(?:tr|triệu)(?:(rưỡi)|(\d{1,3})(k|nghìn|ngàn)?)?$/.exec(t);
  if (m) return Math.round(Number(m[1].replace(',', '.')) * 1e6
    + (m[2] ? 5e5 : !m[3] ? 0 : m[4] ? Number(m[3]) * 1e3 : Number('0.' + m[3]) * 1e6));
  m = /^([\d.,]+)(?:k|nghìn|ngàn)$/.exec(t);
  if (m) return Math.round(so(m[1]) * 1000);
  const n = Number(t.replace(/\D/g, ''));
  if (!isFinite(n)) return 0;
  return n > 0 && n < 1000 ? n * 1000 : n;
};

/* Ô tiền hiện số có dấu chấm cho dễ đọc: 1.250.000. */
const oTien = n => n ? Math.round(n).toLocaleString('vi-VN') : '';

/* "31+30+31+7" → 99. Chủ quán tính gói 3 tháng tặng một tuần đúng kiểu đó. */
const soNgay = v => String(v || '').split('+').reduce((s, x) => s + (parseInt(x, 10) || 0), 0);

const ngayDep  = d => d ? d.slice(8, 10) + '/' + d.slice(5, 7) + '/' + d.slice(0, 4) : '';
const ngayNgan = d => d ? d.slice(8, 10) + '/' + d.slice(5, 7) : '';
const THU = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
const thuCua = d => THU[new Date(d + 'T00:00:00').getDay()];
const congNgay = (d, n) => {
  const x = new Date(d + 'T00:00:00');
  x.setDate(x.getDate() + n);
  return ngayVN(x);
};
const homNay = () => ngayVN(new Date());
const gioPhut = ts => {
  const d = new Date(ts * 1000);
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
};
const ngayGio = ts => ngayNgan(ngayVN(new Date(ts * 1000))) + ' ' + gioPhut(ts);
const PT = {cash: 'Tiền mặt', transfer: 'Chuyển khoản', import: 'Danh sách cũ', debt: 'Ghi nợ', free: 'Không thu tiền'};
const LOAI_DV = {baoluu: 'Bảo lưu', congngay: 'Cộng ngày'};

/* Hạn của hội viên, nói bằng câu lễ tân đọc to được cho khách nghe.

   "left" = số ngày từ hôm nay tới ngày hết hạn. Ngày hết hạn là ngày gói
   HẾT tác dụng (01/11 + 31 ngày = 02/12), nên còn 1 nghĩa là hôm nay là
   buổi cuối, còn 0 nghĩa là từ hôm nay đã hết. */
function hanCua(m){
  const l = m.left;
  if (m.hold_to) return {cls: 'bl', ngan: `bảo lưu tới ${ngayNgan(congNgay(m.hold_to, -1))}`,
                         dai: 'Đang bảo lưu'};
  if (l == null) return {cls: 'chua', ngan: 'chưa có gói', dai: 'Chưa đăng ký gói'};
  if (l > 5)     return {cls: 'con',  ngan: `còn ${l} ngày`, dai: `Còn ${l} ngày`};
  if (l > 1)     return {cls: 'sap',  ngan: `còn ${l} ngày`, dai: `Sắp hết — còn ${l} ngày`};
  if (l === 1)   return {cls: 'sap',  ngan: 'hôm nay là ngày cuối', dai: 'Hôm nay là ngày cuối'};
  if (l === 0)   return {cls: 'het',  ngan: 'hết từ hôm nay', dai: 'Hết hạn từ hôm nay'};
  return {cls: 'het', ngan: `hết ${-l} ngày`, dai: `Đã hết hạn ${-l} ngày`};
}

const nhanKhach = m => (m.kind === 'kho' ? '<span class="badge bad">⚠ Khó</span> '
                       : m.kind === 'de' ? '<span class="badge on">Dễ</span> ' : '')
                     + (m.no_fp ? '<span class="badge warn">🖐 Không quét VT</span>' : '');
/* Nhãn đợt 4: tập quá hạn, đang nợ, thẻ HSSV. */
const nhanThem = m => (m.od && m.od.n ? `<span class="badge ${m.od.n >= m.od.max ? 'bad' : 'warn'}">quá hạn ${m.od.n}/${m.od.max}</span> ` : '')
  + (m.debt > 0 ? `<span class="badge warn">📒 nợ ${tienK(m.debt)}</span> ` : '')
  + (m.student && m.student.status === 'pending' ? '<span class="badge">🎓 chờ duyệt</span> ' : '')
  + (m.student && m.student.status === 'rejected' ? '<span class="badge bad">🎓 thẻ bị từ chối</span> ' : '');

/* Các loại tờ, từ lớn tới nhỏ — dùng chung cho bảng đếm ở Quầy và màn
   nhận / chốt ca / rút két. */
const MENH_GIA = [500000, 200000, 100000, 50000, 20000, 10000, 5000, 2000, 1000];
const tongTo = to => MENH_GIA.reduce((s, v) => s + (parseInt((to || {})[v], 10) || 0) * v, 0);

/* Thu nhỏ ảnh (thẻ HSSV) về tối đa 1280px, JPEG — ~150KB thay vì 3-4MB. */
function thuNhoAnh(nguon, rong, cao){
  const k = Math.min(1, 1280 / Math.max(rong, cao));
  const c = document.createElement('canvas');
  c.width = Math.round(rong * k); c.height = Math.round(cao * k);
  c.getContext('2d').drawImage(nguon, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.8);
}

/* Ảnh chân dung: cắt vuông phần giữa (webcam quầy khổ ngang, mặt ở giữa),
   thu về 320px — ~20KB, đủ rõ để lễ tân nhận mặt. */
function anhVuong(nguon, rong, cao){
  const m = Math.min(rong, cao), n = Math.min(320, m);
  const c = document.createElement('canvas');
  c.width = c.height = n;
  c.getContext('2d').drawImage(nguon, (rong - m) / 2, (cao - m) / 2, m, m, 0, 0, n, n);
  return c.toDataURL('image/jpeg', 0.75);
}

/* Ca đang giao: lúc NHẬN ca thì chọn ca có giờ BẮT ĐẦU gần bây giờ nhất,
   lúc CHỐT ca thì ca có giờ KẾT THÚC gần nhất. Không lấy "ca đang diễn ra"
   — người ta chốt ca sáng lúc 14h05, khi ca chiều đã bắt đầu rồi. */
function caGanNhat(shifts, moc){
  const now = new Date();
  const phut = now.getHours() * 60 + now.getMinutes();
  const p = t => { const [h, m] = String(t).split(':').map(Number); return h * 60 + (m || 0); };
  let chon = null, xa = 1e9;
  for (const s of shifts || []){
    const d = Math.abs(p(s[moc]) - phut);
    if (d < xa){ xa = d; chon = s; }
  }
  return chon ? chon.id : 0;
}

/* Nút nhỏ "đổi sang CK / TM" cho gói vừa bán bấm nhầm cách trả. */
/* Công tắc 2 ô Tiền mặt | Chuyển khoản: ô sáng là cách đang ghi, bấm ô kia
   là đổi luôn (nhầm thì bấm lại ô cũ). */
const nutDoiPt = (duoc, id, pt) => duoc
  ? `<span class="ptgat">${[['cash', '💵 Tiền mặt'], ['transfer', '🏦 Chuyển khoản']].map(([m, ten]) =>
      `<button type="button" class="${pt === m ? 'on' : ''}" ${pt === m ? 'disabled' : `data-act="msPt" data-id="${id}" data-m="${m}"`}>${ten}</button>`).join('')}</span>` : '';

const lechTien = (n, gon) => n === 0 ? `<span class="badge on">${gon ? 'khớp' : 'Khớp ✓'}</span>`
  : n < 0 ? `<span class="badge bad">${gon ? 'thiếu ' + tienK(-n) : 'Thiếu ' + dong(-n)}</span>`
  : `<span class="badge warn">${gon ? 'dư ' + tienK(n) : 'Dư ' + dong(n)}</span>`;

/* Số tiền có dấu: +10.000đ / −20.000đ. */
const soDau = n => (n > 0 ? '+' : n < 0 ? '−' : '') + dong(Math.abs(n));

/* Ô tiền chỉnh đầu ca / thu chi: gõ tới đâu hiện số đủ (510 → 510.000đ) tới
   đó, rời ô thì viết lại có dấu chấm. Không viết lại ngay lúc gõ — gõ "5"
   mà nhảy thành "5.000" thì không gõ tiếp được. */
document.addEventListener('input', e => {
  const t = e.target;
  if (!t || (t.id !== 'dcTien' && t.id !== 'chiTien')) return;
  const o = document.getElementById(t.id === 'dcTien' ? 'dcLech' : 'chiXem');
  if (!o) return;
  const v = t.value.trim(), n = v === '0' ? 0 : doiTien(v);
  if (t.id === 'chiTien') { o.innerHTML = v && n ? `= <b>${dong(n)}</b>` : ''; return; }
  const lech = v ? n - Number(t.dataset.cu) : 0;
  o.innerHTML = !v ? '' : lech === 0 ? `<b>${dong(n)}</b> — đúng bằng số đang tính.`
    : `Tiền đầu ca mới <b>${dong(n)}</b> · ghi một dòng chỉnh <b>${soDau(lech)}</b> vào két.`;
});
document.addEventListener('change', e => {
  const t = e.target;
  if (!t || (t.id !== 'dcTien' && t.id !== 'chiTien') || !t.value.trim()) return;
  t.value = t.value.trim() === '0' ? '0' : oTien(doiTien(t.value));
});

/* Kéo thả để xếp thứ tự.

   Dùng pointer events nên chạy cả chuột lẫn ngón tay — kéo thả kiểu HTML5
   (draggable) không chạy trên điện thoại. Chỉ bắt đầu kéo khi nắm vào tay
   cầm ⋮⋮ (CSS đặt touch-action:none cho nó), nên vuốt chỗ khác vẫn cuộn
   trang bình thường. Kéo sát mép trên / dưới màn hình thì trang tự cuộn.

   o.tay: tay cầm · o.muc: thứ được kéo · o.ds: chỗ thả được (một hay nhiều
   danh sách — món kéo được sang mục khác) · o.xong(el): gọi khi thứ tự đổi. */
function keoTha(root, o){
  if (!root) return;
  root.addEventListener('pointerdown', e => {
    if (e.button > 0) return;
    const tay = e.target.closest(o.tay);
    const el = tay && tay.closest(o.muc);
    if (!el || !root.contains(el)) return;
    e.preventDefault();
    const r = el.getBoundingClientRect();
    const bong = el.cloneNode(true);
    bong.classList.add('keobong');
    Object.assign(bong.style, {left: r.left + 'px', top: r.top + 'px', width: r.width + 'px'});
    document.body.appendChild(bong);
    el.classList.add('keocho');
    document.body.classList.add('dangkeo');
    const truoc = [el.parentNode, el.nextSibling];
    const lech = e.clientY - r.top;
    let x = e.clientX, y = e.clientY;

    const dat = () => {
      bong.style.top = (y - lech) + 'px';
      const duoi = document.elementFromPoint(x, y);
      const ds = duoi && duoi.closest(o.ds);
      if (!ds || !root.contains(ds)) return;
      const cac = [...ds.children].filter(c => c !== el && c.matches(o.muc));
      const sau = cac.find(c => { const b = c.getBoundingClientRect(); return y < b.top + b.height / 2; });
      if (sau){ if (el.nextElementSibling !== sau) ds.insertBefore(el, sau); }
      else if (cac.length){ const cuoi = cac[cac.length - 1]; if (cuoi.nextElementSibling !== el) cuoi.after(el); }
      else if (el.parentNode !== ds) ds.appendChild(el);
    };
    const cuon = setInterval(() => {
      if (y < 70) window.scrollBy(0, -14);
      else if (y > innerHeight - 90) window.scrollBy(0, 14);
      else return;
      dat();
    }, 16);
    const di = ev => { x = ev.clientX; y = ev.clientY; dat(); };
    const tha = () => {
      clearInterval(cuon);
      document.removeEventListener('pointermove', di);
      document.removeEventListener('pointerup', tha);
      document.removeEventListener('pointercancel', tha);
      bong.remove();
      el.classList.remove('keocho');
      document.body.classList.remove('dangkeo');
      if (el.parentNode !== truoc[0] || el.nextSibling !== truoc[1]) o.xong(el);
    };
    document.addEventListener('pointermove', di);
    document.addEventListener('pointerup', tha);
    document.addEventListener('pointercancel', tha);
  });
}

/* Ai đứng tên lần nhận ca / chốt ca này.

   Máy tính ở quầy đăng nhập MỘT tài khoản chung, còn mỗi nhân viên chấm
   công trên điện thoại của mình — nên máy quầy hỏi "ai nhận ca?" và chỉ cho
   chọn trong những người ĐANG chấm công vào (on_duty). Chốt ca thì người
   đang giữ ca đứng đầu. Chủ / quản lý tự làm cho mình thì có thêm chính họ. */
function dsNguoi(d, gc){
  const k = d.drawer, toi = API.user.id;
  const ds = [];
  const them = (id, name, ghi) => { if (id && !ds.some(x => x.id === id)) ds.push({id, name, ghi}); };
  if (gc.mode !== 'open' && k.received) them(k.received.employee_id, k.received.who, 'đang giữ ca');
  (d.on_duty || []).forEach(x => them(x.id, x.name, 'vào ca ' + gioPhut(x.since)));
  if (API.isManager()) them(toi, API.user.name, 'tôi');
  return ds;
}

/* Giờ ca, kiểu "05:00–11:30". */
const gioCa = c => String(c.start_time).slice(0, 5) + '–' + String(c.end_time).slice(0, 5);

/* ============================================================
   MÀN HÌNH
   ============================================================ */
Object.assign(Views, {

/* ---------------- quy trình một ca của nhân viên ----------------
   Vào ca → Nhận ca → Làm & chốt ca → Ra ca.

   Chấm công làm trên ĐIỆN THOẠI của từng người; nhận ca, bán hàng, chốt ca
   làm trên MÁY TÍNH ở quầy. Hai máy cùng nói chuyện với một máy chủ, nên màn
   này tự hỏi lại vài giây một lần (App.theoDoiHome): ở quầy bấm nhận ca xong
   là điện thoại tự sang bước 3, chốt ca xong tự hiện nút RA CA. Màn này chỉ
   có một nút to cho bước đang tới; các việc của máy quầy thì chỉ dẫn bằng
   chữ, kèm nút nhỏ "làm trên điện thoại này" phòng khi máy quầy hỏng. */
quyTrinh(st, f, chuaChon){
  const nhan = f.received, caMo = f.can_open;
  /* Nhân viên không làm két trên điện thoại (máy chủ cũng chặn) — chỉ chủ /
     quản lý mới có nút dự phòng "làm trên máy này". */
  const ql = API.isManager();
  const buoc = f.mine ? 3 : !st.in_shift ? 1 : f.closed ? 4 : 2;
  const B = [[1, 'Vào ca'], [2, 'Nhận ca'], [3, 'Làm & chốt ca'], [4, 'Ra ca']];
  const dai = `<div class="buoc qt">${B.map(([n, t]) => `<span class="${n === buoc ? 'on' : n < buoc ? 'xong' : ''}">
      <i>${n < buoc ? '✓' : n}</i>${t}</span>`).join('')}</div>`;
  const gioCaCa = (f.shifts || []).map(c => 'ca ' + esc(c.name) + ' ' + gioCa(c)).join(' · ');
  const cho = '<div class="qtcho"><i></i>màn này tự chuyển bước khi máy quầy làm xong</div>';
  const thu = f.test_until ? `<div class="card canh qtthe">🧪 Đang chế độ thử — không chặn giờ ca, chấm công không cần ở quán (tới ${gioPhut(f.test_until)})</div>` : '';

  let chinh = '';
  if (buoc === 1) chinh = `<button class="punch" data-act="punch" ${chuaChon ? 'disabled' : ''}>VÀO CA
      <small>${chuaChon ? 'chọn bên ở trên đã' : 'chấm công bắt đầu làm'}</small></button>`;

  if (buoc === 2){
    chinh = nhan
      /* Hiếm: người trước chưa chốt / chưa bàn giao mà mình đã vào. */
      ? `<div class="card canh qtthe"><b>Ca ${esc(nhan.shift_name)} đang do ${esc(nhan.who || '')} giữ</b>
          <p class="dim">${esc(nhan.who || '')} nhận lúc ${gioPhut(nhan.at)}. Chờ ${esc(nhan.who || '')} chốt ca hoặc
            “Bàn giao giữa ca” trên máy quầy, rồi bạn nhận ca.</p></div>${cho}`
      : caMo
      ? `<div class="card qtthe qtviec"><div class="qtso">2</div>
          <div><b>Ra máy tính ở quầy → bấm “Nhận ca”</b>
          <p class="dim">Chọn tên bạn, đếm két và hàng ca trước để lại. Đang tới ca <b>${esc(caMo.name)}</b>.</p></div></div>${cho}
          ${ql ? '<button class="btn ghost nho qtphu" data-act="gcMo" data-m="open">Nhận ca trên máy này</button>' : ''}`
      : `<div class="card qtthe"><b>Chưa tới giờ nhận ca</b><p class="dim">${gioCaCa} — nhận sớm được 1 tiếng.</p></div>`;
  }

  if (buoc === 3) chinh = `<div class="card qtthe ok qtviec"><div class="qtso">3</div>
      <div><b>Bạn đang giữ ca ${esc(nhan.shift_name)}</b> · nhận lúc ${gioPhut(nhan.at)}
      <p class="dim">Bán hàng, đăng ký gói trên máy quầy. Hết ca: ở máy quầy bấm <b>“Chốt ca”</b>
        (hoặc “Bàn giao giữa ca” nếu có người làm tiếp), rồi quay lại đây chấm công ra.</p></div></div>${cho}
    ${ql ? `<div class="hai" style="margin-top:12px">
      <button class="btn ghost nho" data-act="tab" data-id="pos">Mở quầy trên máy này</button>
      <button class="btn ghost nho" data-act="gcMo" data-m="close">Chốt ca trên máy này</button>
    </div>` : ''}`;

  if (buoc === 4) chinh = `<div class="card qtthe ok">✓ Đã ${f.closed.mid ? 'bàn giao' : 'chốt'} ca <b>${esc(f.closed.shift_name)}</b> lúc ${gioPhut(f.closed.at)}</div>
    <button class="punch out" data-act="punch">RA CA<small>đã làm ${(st.today_open_hours || 0).toLocaleString('vi-VN', {maximumFractionDigits: 1})} giờ</small></button>`;

  return thu + dai + chinh;
},

/* ---------------- ô tóm tắt trên màn Hôm nay của chủ ---------------- */
gymToday(g){
  const thu = g.member + g.sale;
  const nhan = g.drawer.received;
  return `<div class="stats">
      <div class="stat"><div class="n">${tienK(thu)}</div><div class="l">Thu hôm nay</div></div>
      <div class="stat"><div class="n">${tienK(g.member)}</div><div class="l">Gói tập · ${g.member_n} lượt</div></div>
      <div class="stat"><div class="n">${tienK(g.sale)}</div><div class="l">Bán hàng</div></div>
      <div class="stat"><div class="n">${tienK(g.drawer.expected_cash)}</div><div class="l">Két đang có</div></div>
    </div>
    ${Views.nhamQl(g.voids)}
    <div class="list" style="margin-bottom:12px">
      <button class="item" data-act="tab" data-id="pos" style="width:100%;text-align:left">
        <span class="grow">${nhan
          ? `Ca ${esc(nhan.shift_name)}: <b>${esc(nhan.who || '')}</b> nhận lúc ${gioPhut(nhan.at)}`
          : '<b style="color:var(--warn)">Ca hiện tại chưa ai nhận ca</b>'}</span>
        ${nhan ? (nhan.cash_diff || nhan.item_diff ? '<span class="badge warn">nhận có lệch</span>' : '<span class="badge on">khớp</span>') : ''}
        <span class="dim">›</span>
      </button>
      ${g.cards ? `<button class="item" data-act="tab" data-id="cards" style="width:100%;text-align:left">
        <span class="grow">🎓 <b style="color:var(--warn)">${g.cards}</b> thẻ HSSV chờ duyệt</span><span class="dim">›</span>
      </button>` : ''}
      ${g.nhac && g.nhac.sap + g.nhac.het ? `<button class="item" data-act="tab" data-id="nhacHan" style="width:100%;text-align:left">
        <span class="grow">⏰ Nhắc gia hạn: <b style="color:var(--warn)">${g.nhac.sap}</b> sắp hết${g.nhac.het ? ` · <b style="color:var(--warn)">${g.nhac.het}</b> vừa hết` : ''}</span><span class="dim">›</span>
      </button>` : ''}
      ${g.fp_cho ? `<button class="item" data-act="tab" data-id="fpOld" style="width:100%;text-align:left">
        <span class="grow">🖐 <b style="color:var(--warn)">${g.fp_cho}</b> lần máy quầy lấy lại vân tay chờ xem</span><span class="dim">›</span>
      </button>` : ''}
      <button class="item" data-act="cdMo" style="width:100%;text-align:left">
        <span class="grow">Lịch sử chốt ca — đăng ký, bán hàng của từng ca</span>
        <span class="dim">›</span>
      </button>
      <button class="item" data-act="memSap" data-loc="con" style="width:100%;text-align:left">
        <span class="grow"><b>${g.active}</b> hội viên còn hạn</span>
        <span class="dim">›</span>
      </button>
    </div>`;
},

/* ---------------- hội viên: danh sách ---------------- */
/* kieu: '' = tất cả hội viên, 'luuy' = khách lưu ý, 'no' = khách đang nợ. */
members(d, q, loc, kieu){
  const c = d.counts || {};
  const luuY = kieu === 'luuy', no = kieu === 'no';
  const chip = (id, ten, n) => `<button class="chip${loc === id ? ' on' : ''}" data-act="memLoc" data-loc="${id}">
      ${ten}${n != null ? ` <i>${n}</i>` : ''}</button>`;
  return `<div class="wrap">
    <div class="row" style="margin-bottom:12px">
      <h2 class="grow">Hội viên</h2>
      ${API.isManager() ? '<button class="btn ghost nho" data-act="tab" data-id="memImport">Nhập từ Excel</button>' : ''}
      <button class="btn pri nho" data-act="memNew">+ Thêm</button>
    </div>
    ${VanTay.duocDung() ? '<div id="vtKhung"></div>' : ''}
    <div class="seg dau" style="margin-bottom:12px">
      <button data-act="memMode" data-m="" class="${kieu ? '' : 'on'}">Tất cả hội viên</button>
      <button data-act="memMode" data-m="luuy" class="${luuY ? 'on warn' : ''}">⚠ Khách lưu ý${c.luuy ? ` <i>${c.luuy}</i>` : ''}</button>
      <button data-act="memMode" data-m="no" class="${no ? 'on bad' : ''}">💸 Đang nợ${c.no ? ` <i>${c.no}</i>` : ''}</button>
    </div>
    ${luuY ? `<p class="dim" style="margin:-2px 0 10px">Khách khó tính hoặc không quét được vân tay — ra cửa là tra tên ở đây,
      khỏi phải dò cả danh sách. Đánh dấu trong hồ sơ từng người.</p>` : ''}
    ${no ? `<div class="card notong"><span class="grow"><b>${c.no || 0}</b> khách đang nợ</span>
        <b class="am">${dong(c.no_sum || 0)}</b></div>
      <p class="dim" style="margin:-4px 0 10px">Nợ nhiều nhất ở trên. Khách tới thì nhắc; trả nợ ở hồ sơ khách (mục Công nợ).</p>` : ''}
    <input id="memQ" class="timkiem" type="search" value="${esc(q)}" autocomplete="off"
           autocapitalize="off" autocorrect="off" spellcheck="false"
           placeholder="${luuY ? 'Tìm trong khách lưu ý' : no ? 'Tìm trong khách đang nợ' : 'Tìm tên, số điện thoại hoặc mã vân tay'}">
    ${kieu ? '' : `<div class="chips dem${q.trim() ? ' an' : ''}" id="memLoc">
      ${chip('sap', 'Sắp hết hạn', c.sap)}${chip('con', 'Còn hạn', c.con)}
      ${chip('het', 'Hết hạn', c.het)}${chip('chua', 'Chưa có gói', c.chua)}${chip('moi', 'Đăng ký gần đây', c.moi)}${chip('all', 'Tất cả', c.tat_ca)}
    </div>`}
    <div id="memList">${Views.memRows(d, q, kieu)}</div>
  </div>`;
},

memRows(d, q, kieu){
  const rows = d.rows || [];
  const luuY = kieu === 'luuy', no = kieu === 'no';
  if (!rows.length){
    const t = (q || '').trim();
    return `<div class="card trong">
      <p class="muted" style="margin:0 0 12px">${t ? `Không thấy ai khớp “${esc(t)}”.`
        : luuY ? 'Chưa đánh dấu khách nào. Mở hồ sơ, bấm “⚠ Khó” hoặc “Không quét được vân tay”.'
        : no ? 'Không có khách nào đang nợ. 👍'
        : d.dkGan ? 'Chưa có ai đăng ký gói trong 7 ngày qua.'
        : 'Chưa có ai trong mục này.'}</p>
      ${t && !kieu ? `<button class="btn pri" data-act="memNew">+ Thêm “${esc(t)}” làm hội viên mới</button>` : ''}
    </div>`;
  }
  return `<div class="list">${rows.map(m => {
    const h = hanCua(m);
    return `<button class="item mem" data-act="memOpen" data-id="${m.id}">
      <div class="grow">
        <b>${esc(m.name)}</b> ${nhanKhach(m)} ${nhanThem(m)}
        <div class="dim">${[m.phone, m.package_name, m.fp_code ? 'vân tay #' + m.fp_code : '']
                            .filter(Boolean).map(esc).join(' · ') || '&nbsp;'}</div>
        ${luuY && m.note ? `<div class="ghichukh">${esc(m.note)}</div>` : ''}
        ${m.dk ? `<div class="dkgan"><b class="${m.dk.moi ? 'moi' : ''}">${m.dk.moi ? '🆕 Đăng ký mới' : '🔁 Gia hạn'}</b>
          · ${esc(m.dk.goi)} · ${dong(m.dk.gia)} ${PT[m.dk.pt] ? '(' + PT[m.dk.pt].toLowerCase() + ')' : ''}
          · ${ngayGio(m.dk.at)}${m.dk.who ? ' · ' + esc(m.dk.who) : ''}</div>` : ''}
      </div>
      ${no ? `<div class="hh nocot"><b class="am">${dong(m.debt)}</b><i>${m.debt_limit ? 'hạn mức ' + tienK(m.debt_limit) : 'đang nợ'}</i></div>`
      : `<div class="hh ${h.cls}">${m.end_date && !m.hold_to ? `<b>${ngayNgan(congNgay(m.end_date, -1))}</b>` : ''}<i>${h.ngan}</i></div>`}
    </button>`;
  }).join('')}</div>
  ${rows.length >= 80 && !no ? '<p class="dim" style="text-align:center">Hiện 80 người đầu — gõ thêm chữ để lọc.</p>' : ''}`;
},

/* ---------------- hội viên: hồ sơ ---------------- */
member(d, suaId, packs){
  const m = d.member, h = hanCua(m);
  const ql = d.can_manage;

  const moTa = r => {
    if (r.kind === 'baoluu') return {
      ten: `⏸ Bảo lưu ${r.days} ngày`,
      ngay: `nghỉ ${ngayDep(r.hold_from)} → ${ngayDep(congNgay(r.hold_to, -1))} · hạn lùi tới ${ngayDep(r.end_date)}`};
    if (r.kind === 'congngay') return {
      ten: `➕ ${esc(r.package_name)} · ${r.days} ngày`, ngay: `hạn tới ${ngayDep(r.end_date)}`};
    return {ten: esc(r.package_name),
            ngay: (r.start_date ? ngayDep(r.start_date) + ' → ' : 'hết hạn ') + ngayDep(r.end_date)};
  };

  const lichSu = d.history.length ? d.history.map(r => {
    if (r.id === suaId){
      /* Dòng gói tập: chủ / quản lý đổi được sang gói khác + ngày bắt đầu;
         hết hạn tự = bắt đầu + số ngày gói (vẫn sửa tay được). */
      const goi = r.kind === 'goi' ? (packs || []).filter(p => p.kind === 'goi') : [];
      const coGoi = goi.some(p => p.id === r.package_id);
      const sauNo = d.history.some(x => x.id !== r.id && x.start_date && x.start_date >= r.end_date);
      const suaTien = r.kind === 'goi' && (r.method === 'cash' || r.method === 'transfer');
      return `<div class="item cot msform" data-days="${r.days}">
      <b>${moTa(r).ten}</b>
      ${goi.length ? `<div class="field" style="width:100%;margin-top:8px"><label>Gói tập</label>
        <select id="msGoi">
          ${coGoi ? '' : `<option value="0" data-days="${r.days}" selected>${esc(r.package_name)} (giữ nguyên)</option>`}
          ${goi.map(p => `<option value="${p.id}" data-days="${p.days}" data-gia="${p.price}" ${p.id === r.package_id ? 'selected' : ''}>${esc(p.name)} · ${p.days} ngày</option>`).join('')}
        </select></div>` : ''}
      <div class="hai" style="width:100%;margin-top:8px">
        <div class="field"><label>Bắt đầu</label><input type="date" id="msStart" value="${esc(r.start_date)}"></div>
        <div class="field"><label>Hết hạn${r.kind === 'goi' ? ' <span class="dim">(tự tính)</span>' : ''}</label><input type="date" id="msEnd" value="${esc(r.end_date)}"></div>
      </div>
      ${suaTien ? `<div class="field" style="width:100%"><label>Số tiền khách đóng <span class="dim">(đang ghi ${dong(r.price)} · ${PT[r.method]})</span></label>
        <div class="otien"><input id="msGia" inputmode="numeric" value="${oTien(r.price)}" data-cu="${r.price}"></div></div>
        ${r.closed ? `<div class="field" id="msChenhO" style="width:100%" hidden><label>Tiền chênh lệch <b id="msChenhSo"></b></label>
          <select id="msChenh">
            <option value="ket">Tiền mặt — đưa / trả ngay tại két ca này</option>
            <option value="ngoai" ${r.method === 'transfer' ? 'selected' : ''}>Không qua két (chuyển khoản, hoặc chỉ sửa sổ)</option>
          </select>
          <p class="dim" style="margin:4px 0 0">Ca bán gói này đã chốt — biên bản chốt giữ số cũ. Chọn tiền mặt thì máy ghi một dòng Thu vào (âm nếu trả lại) ở két ca đang chạy.</p></div>`
        : `<p class="dim" style="margin:0 0 8px" id="msChenhGoi" hidden>Ca này chưa chốt — két tự tính lại theo số mới (${PT[r.method]}).</p>`}` : ''}
      ${sauNo ? `<p class="dim" style="margin:0 0 8px">⚠ Khách còn gói nối phía sau — gói đó không tự dời ngày.</p>` : ''}
      <div class="row"><button class="btn pri nho" data-act="msSave" data-id="${r.id}">Lưu</button>
        <button class="btn ghost nho" data-act="msEdit" data-id="0">Thôi</button></div>
    </div>`;
    }
    const t = moTa(r);
    return `<div class="item ${r.kind !== 'goi' ? 'dv' : ''}">
      <div class="grow">
        <b>${t.ten}</b>
        <div class="dim">${t.ngay}${r.note ? ' · ' + esc(r.note) : ''}</div>
        <div class="dim">${r.method === 'import' ? 'nhập từ danh sách cũ'
           : `${r.price ? dong(r.price) + ' · ' + PT[r.method] : 'miễn phí'} · ${esc(r.who || '')} · ${ngayGio(r.at)}`}
          ${nutDoiPt(r.price && (r.method === 'cash' || r.method === 'transfer') && (!r.closed || ql), r.id, r.method)}</div>
        ${r.can_end_hold ? `<button class="btn nho" data-act="holdEnd" data-id="${r.id}" style="margin-top:8px">
            Khách đi tập lại hôm nay</button>` : ''}
      </div>
      ${ql ? `<button class="suabtn" data-act="msEdit" data-id="${r.id}" title="${r.kind === 'goi' ? 'Đổi gói / ngày' : 'Sửa ngày'}">✎</button>` : ''}
      ${r.can_del ? `<button class="xoa" data-act="msDel" data-id="${r.id}" title="Xoá">×</button>` : ''}
    </div>`;
  }).join('') : '<div class="item"><span class="muted">Chưa đăng ký gói nào.</span></div>';

  const k = m.kind;
  return `<div class="wrap">
    <button class="lui" data-act="tab" data-id="members">‹ Hội viên</button>
    <div class="card han ${h.cls}">
      <div class="hanchu">${h.dai}</div>
      ${m.hold_to ? `<div class="hanngay">Nghỉ tới hết ${ngayDep(congNgay(m.hold_to, -1))} · tập lại từ ${ngayDep(m.hold_to)}</div>
        <div class="dim">hạn mới ${ngayDep(m.end_date)}${m.package_name ? ' · gói ' + esc(m.package_name) : ''}</div>`
      : m.end_date ? `<div class="hanngay">Hết hạn ${thuCua(m.end_date)}, ${ngayDep(m.end_date)}</div>
        <div class="dim">tập được tới hết ngày ${ngayDep(congNgay(m.end_date, -1))}
          ${m.package_name ? ' · gói ' + esc(m.package_name) : ''}</div>` : ''}
    </div>
    ${m.od ? Views.theQuaHan(m, ql) : ''}
    ${m.student && m.student.status ? Views.theHssv(m, d, ql) : ''}

    <div class="row" style="margin:4px 0 12px;align-items:flex-start">
      <div class="grow">
        <h2>${esc(m.name)}</h2>
        <div class="dim">${m.phone ? (m.phone_hidden ? esc(m.phone) : `<a href="tel:${esc(m.phone)}" class="lienket">${esc(m.phone)}</a>`) : 'chưa có số điện thoại'}
          ${m.fp_code ? ' · vân tay #' + esc(m.fp_code) : ''}</div>
      </div>
      <button class="btn ghost nho" data-act="memEdit">Sửa</button>
    </div>

    ${Views.anhVt(d)}

    <div class="hai" style="margin-bottom:12px">
      <button class="btn pri" data-act="memRenew">${m.left != null && m.left > 0 ? 'Gia hạn gói' : 'Đăng ký gói'}</button>
      <button class="btn" data-act="memAddon">Dịch vụ thêm</button>
    </div>

    <div class="card">
      <h3>Khách thế nào?</h3>
      <div class="seg">
        <button data-act="memKind" data-k="de"  class="${k === 'de' ? 'on ok' : ''}">😊 Dễ</button>
        <button data-act="memKind" data-k=""    class="${k === '' ? 'on' : ''}">Thường</button>
        <button data-act="memKind" data-k="kho" class="${k === 'kho' ? 'on bad' : ''}">⚠ Khó</button>
      </div>
      <button class="bat${m.no_fp ? ' on' : ''}" data-act="memNoFp">
        <span class="hop">${m.no_fp ? '✓' : ''}</span>
        <span class="grow"><b>🖐 Không quét được vân tay</b>
          <span class="dim">vân tay mờ, hoặc không chịu quét — hiện trong tab Khách lưu ý</span></span>
      </button>
      <input id="memNote" class="o" style="margin-top:10px;font-size:14px" value="${esc(m.note)}"
             placeholder="Ghi chú cho người trực sau: hay quên thẻ, hay cãi giá…">
    </div>

    ${Views.theNo(d, ql)}

    <h3 class="muc">Lịch sử gói & dịch vụ</h3>
    <div class="list">${lichSu}</div>
    ${ql ? `<button class="btn ghost" data-act="memDel" style="margin-top:14px;color:var(--bad)">Xoá hồ sơ</button>` : ''}
  </div>`;
},

/* Khách hết hạn tới tập: ghi từng lần (tối đa 3), nhắc gia hạn. */
theQuaHan(m, ql){
  const o = m.od, du = o.n >= o.max, nay = homNay();
  const ngay = o.days.map(x => `<span class="odngay">${ngayNgan(x.day)}${x.extra ? ' <i>QL cho</i>' : ''}${x.day === nay || ql
      ? `<button class="xoa" data-act="odDel" data-id="${x.id}" title="Huỷ lần này">×</button>` : ''}</span>`).join('');
  return `<div class="card odthe${du ? ' du' : ''}">
    <b>Tập quá hạn ${o.n}/${o.max} lần</b>
    <div class="dim">${o.n ? `Lần gia hạn tới, gói tính từ <b>${ngayDep(o.first)}</b> — ngày tập quá hạn đầu tiên.`
      : `Khách hết hạn tới tập thì bấm ghi lại (tối đa ${o.max} lần) và nhắc khách gia hạn.`}</div>
    ${o.n ? `<div class="odds">${ngay}</div>` : ''}
    ${o.today ? '<div class="odxong">✓ Đã ghi hôm nay — nhắc khách gia hạn</div>'
      : du && !ql ? `<p class="canhchu" style="margin:10px 0 0">Đã đủ ${o.max} lần — khách phải gia hạn mới tập tiếp. Muốn cho tập thêm thì nhờ quản lý.</p>`
      : `<button class="btn ${du ? '' : 'pri'}" data-act="odGhi" style="margin-top:10px">${du
          ? `Cho tập thêm hôm nay (quá ${o.max} lần — quản lý cho)` : `✓ Cho tập hôm nay (lần ${o.n + 1}/${o.max})`}</button>`}
  </div>`;
},

/* Tình trạng thẻ HSSV trên hồ sơ. */
theHssv(m, d, ql){
  const s = m.student;
  const chu = {
    pending:  ['⏳ Thẻ HSSV đang chờ quản lý duyệt', ''],
    ok:       ['✓ Thẻ HSSV đã duyệt — hiệu lực tới ' + ngayDep(s.until), 'ok'],
    expired:  ['Thẻ HSSV hết hiệu lực từ ' + ngayDep(s.until) + ' — lần gia hạn gói HSSV tới phải chụp thẻ mới', 'warn'],
    rejected: ['✗ Thẻ HSSV bị từ chối' + (s.note ? ': ' + s.note : ''), 'bad'],
  }[s.status];
  if (!chu) return '';
  return `<div class="card hssvthe ${chu[1]}">
    <span class="grow">🎓 ${esc(chu[0])}
      ${s.status === 'rejected' ? '<span class="dim">Khách đã mua giá HSSV — thu thêm phần chênh với giá thường (hỏi quản lý).</span>' : ''}</span>
    ${ql && (d.cards || []).length ? `<button class="btn nho" data-act="tab" data-id="cards">${s.status === 'pending' ? 'Duyệt ›' : 'Xem thẻ ›'}</button>` : ''}
  </div>`;
},

/* Công nợ trên hồ sơ: đang nợ bao nhiêu, thu nợ, lịch sử. Chủ bật / tắt
   "cho ghi nợ" và hạn mức ngay tại đây. */
theNo(d, ql){
  const m = d.member, rows = d.debt_rows || [];
  if (!ql && !m.debt_ok && !m.debt && !rows.length) return '';
  return `<div class="card nothe">
    <div class="row" style="gap:10px"><h3 class="grow" style="margin:0">📒 Công nợ</h3>
      <b class="${m.debt > 0 ? 'nodo' : 'dim'}">${m.debt > 0 ? 'đang nợ ' + dong(m.debt) : 'không nợ'}</b></div>
    ${ql ? `<div class="nocai">
        <button class="bat${m.debt_ok ? ' on' : ''}" data-act="noBat"><span class="hop">${m.debt_ok ? '✓' : ''}</span>
          <span class="grow"><b>Cho ghi nợ</b><span class="dim">máy quầy bán thiếu được cho khách này</span></span></button>
        <label class="nohm"><span>Hạn mức</span><input id="noHm" class="o num" inputmode="numeric"
          value="${m.debt_limit ? oTien(m.debt_limit) : ''}" placeholder="không giới hạn"></label>
      </div>`
    : `<div class="dim" style="margin-top:4px">${m.debt_ok ? 'Được ghi nợ' + (m.debt_limit ? ' tới ' + dong(m.debt_limit) : '') + ' — chọn "Ghi nợ" lúc thu tiền ở Quầy.' : 'Chủ chưa cho ghi nợ.'}</div>`}
    ${m.debt > 0 ? `<div id="noTra"><button class="btn pri nho" data-act="noTraMo" style="margin-top:10px">Thu nợ</button></div>` : ''}
    ${rows.length ? `<div class="list nods">${rows.map(r => `<div class="item">
        <div class="grow"><b>${r.type === 'sale' ? 'Ghi nợ' : 'Trả nợ'}</b> <span class="dim">${r.type === 'sale' ? esc(r.what) : PT[r.what] || ''}</span>
          <div class="dim">${ngayGio(r.at)} · ${esc(r.who || '')}</div></div>
        <span class="tienkh ${r.type === 'pay' ? 'tra' : ''}">${r.type === 'pay' ? '−' : '+'}${dong(r.amount)}</span>
        ${r.can_del ? `<button class="xoa" data-act="noXoa" data-type="${r.type}" data-id="${r.id}" title="Huỷ">×</button>` : ''}
      </div>`).join('')}</div>` : ''}
  </div>`;
},

noTra(m, pt){
  return `<div class="hai" style="margin-top:10px">
      <div class="field"><label>Khách trả</label><input id="noTien" class="sotien" inputmode="numeric" value="${oTien(m.debt)}"></div>
      <div class="field"><label>Trả bằng</label><div class="seg">
        <button data-act="noPt" data-m="cash" class="${pt === 'cash' ? 'on' : ''}">💵 Tiền mặt</button>
        <button data-act="noPt" data-m="transfer" class="${pt === 'transfer' ? 'on' : ''}">🏦 CK</button></div></div>
    </div>
    <div class="row"><button class="btn ghost nho" data-act="noTraThoi">Thôi</button>
      <button class="btn pri grow" data-act="noTraLuu">Thu nợ</button></div>`;
},

/* ---------------- công nợ khách (chủ) ---------------- */
debts(rows){
  const no = rows.filter(r => r.debt > 0);
  const tong = no.reduce((s, r) => s + r.debt, 0);
  return `<div class="wrap">
    <button class="lui" data-act="tab" data-id="more">‹ Thêm</button>
    <h2>Công nợ khách</h2>
    <div class="stats"><div class="stat"><div class="n">${tienK(tong)}</div><div class="l">Đang nợ · ${no.length} khách</div></div></div>
    <div class="list">${rows.length ? rows.map(r => `<button class="item" data-act="memOpen" data-id="${r.id}" style="width:100%;text-align:left">
        <div class="grow"><b>${esc(r.name)}</b> ${r.debt_ok ? '' : '<span class="badge">đã tắt ghi nợ</span>'}
          <div class="dim">${r.debt_limit ? 'hạn mức ' + dong(r.debt_limit) : 'không giới hạn'}${r.last_debt ? ' · nợ gần nhất ' + ngayGio(r.last_debt) : ''}${r.last_pay ? ' · trả gần nhất ' + ngayGio(r.last_pay) : ''}</div></div>
        <b class="${r.debt > 0 ? 'nodo' : 'dim'}">${r.debt > 0 ? dong(r.debt) : 'hết nợ'}</b><span class="dim">›</span>
      </button>`).join('')
      : '<div class="item"><span class="muted">Chưa có khách nào được ghi nợ.</span></div>'}</div>
    <p class="dim" style="margin-top:12px">Cho khách quen bán thiếu: mở hồ sơ khách → thẻ <b>📒 Công nợ</b> → bật "Cho ghi nợ", đặt hạn mức nếu cần.
      Ở Quầy chọn <b>📒 Ghi nợ</b> khi thu tiền.</p>
  </div>`;
},

/* ---------------- duyệt thẻ HSSV (chủ) ---------------- */
cards(d){
  /* Duyệt tới hết một THÁNG (hạn thẻ HSSV thường ghi tháng / năm). Mặc
     định 12 tháng nữa — chủ chỉnh theo hạn in trên thẻ. */
  const t = new Date(d.today + 'T00:00:00'); t.setMonth(t.getMonth() + 12);
  const han = t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0');
  return `<div class="wrap">
    <button class="lui" data-act="tab" data-id="more">‹ Thêm</button>
    <h2>Duyệt thẻ HSSV</h2>
    <p class="dim" style="margin:2px 0 14px">Lễ tân chụp thẻ trong app hoặc gửi ảnh vào nhóm Zalo khi bán gói HSSV, khách tập luôn.
      Duyệt thì chọn tháng / năm thẻ hết hạn — tới hết tháng đó gia hạn gói HSSV không phải gửi ảnh lại.
      Từ chối thì hồ sơ khách báo đỏ để lễ tân thu thêm phần chênh.</p>
    ${d.pending.length ? d.pending.map(c => `<div class="card thehs" data-id="${c.id}">
        <div><b>${esc(c.member)}</b> <button class="lienket" data-act="memOpen" data-id="${c.member_id}">hồ sơ ›</button>
          <div class="dim">${c.package_name ? esc(c.package_name) + (c.price ? ' · ' + dong(c.price) : '') + ' · ' : ''}${esc(c.who || '')} ${c.via === 'zalo' ? 'gửi Zalo' : 'chụp'} ${ngayGio(c.created_at)}</div></div>
        ${c.via === 'zalo' || !c.photo
          ? `<div class="zalothe">📨 Ảnh thẻ đã gửi vào <b>nhóm Zalo</b> lúc ${ngayGio(c.created_at)} — mở Zalo xem ảnh của <b>${esc(c.member)}</b> rồi duyệt ở đây.</div>`
          : `<img class="anhthe" src="${c.photo}" alt="Thẻ HSSV" data-act="anhTo">`}
        <div class="hai">
          <div class="field"><label>Thẻ hiệu lực tới hết tháng</label><input type="month" class="tdHan" value="${han}"></div>
          <div class="field"><label>Lý do (nếu từ chối)</label><input class="tdLyDo" placeholder="thẻ hết hạn, không rõ ảnh…" autocomplete="off"></div>
        </div>
        <div class="row"><button class="btn ghost nho" data-act="tdTuChoi" data-id="${c.id}" style="color:var(--bad)">Từ chối</button>
          <button class="btn pri grow" data-act="tdDuyet" data-id="${c.id}">✓ Duyệt</button></div>
      </div>`).join('')
    : '<div class="card trong"><p class="muted" style="margin:0">Không có thẻ nào chờ duyệt.</p></div>'}
    ${d.done.length ? `<h3 class="muc">Đã xử lý gần đây</h3><div class="list">${d.done.map(c => `<div class="item cot">
        <div class="row" style="width:100%;gap:10px"><div class="grow"><b>${esc(c.member)}</b>
          ${c.status === 'ok' ? '<span class="badge on">đã duyệt</span>' : '<span class="badge bad">từ chối</span>'}
          <div class="dim">${c.status === 'ok' ? 'hiệu lực tới ' + ngayDep(c.valid_until) : esc(c.note)} · ${esc(c.reviewer || '')}${c.reviewed_at ? ' ' + ngayGio(c.reviewed_at) : ''}</div></div>
          ${c.via === 'zalo' ? '<span class="dim">ảnh ở Zalo</span>' : `<button class="btn ghost nho" data-act="tdXem" data-id="${c.id}">Xem ảnh</button>`}</div>
        <div id="tdAnh${c.id}"></div>
      </div>`).join('')}</div>` : ''}
  </div>`;
},

/* ---------------- vân tay lấy lại (chủ) ---------------- */
fpOld(d){
  const LY = {lay_lai: 'lấy lại', xoa: 'xoá', khoi_phuc: 'thay khi khôi phục'};
  const mauCu = o => `mẫu cũ ${o.source === 'pigym' ? 'từ piGym' : 'lấy ở quầy'}${o.taken_at ? ' ' + ngayGio(o.taken_at) : ''}${o.taken_who ? ' · ' + esc(o.taken_who) : ''}`;
  return `<div class="wrap">
    <button class="lui" data-act="tab" data-id="more">‹ Thêm</button>
    <h2>Vân tay lấy lại</h2>
    <p class="dim" style="margin:2px 0 14px">Máy quầy được lấy lại vân tay cho khách tối đa vài lần mỗi ngày (hôm nay còn ${d.left} lượt).
      Mẫu cũ không mất — nằm ở đây 90 ngày. Thấy đúng thì bấm <b>Đã xem</b>; thấy lấy bừa thì <b>Khôi phục mẫu cũ</b>,
      máy quầy tự nạp lại trong vài phút.</p>
    ${d.pending.length ? d.pending.map(o => `<div class="card fpcu">
        <div class="row" style="gap:12px;align-items:flex-start">
          ${o.photo ? `<img class="fpcuanh" src="${esc(o.photo)}" alt="">` : '<div class="fpcuanh trong">🙂</div>'}
          <div class="grow"><b>${esc(o.member)}</b> <button class="lienket" data-act="memOpen" data-id="${o.member_id}">hồ sơ ›</button>
            <div>🖐 Ngón ${o.finger + 1} · <b>${esc(o.who || '?')}</b> lấy lại lúc ${ngayGio(o.created_at)}</div>
            <div class="dim">${mauCu(o)}${o.now_at ? '' : ' · ngón này hiện không còn mẫu'}</div></div>
        </div>
        <div class="row" style="margin-top:10px">
          <button class="btn ghost nho" data-act="fpKhoiPhuc" data-id="${o.id}" style="color:var(--bad)">↩ Khôi phục mẫu cũ</button>
          <button class="btn pri grow" data-act="fpDaXem" data-id="${o.id}">✓ Đã xem, giữ mẫu mới</button></div>
      </div>`).join('')
    : '<div class="card trong"><p class="muted" style="margin:0">Không có lần lấy lại nào chờ xem.</p></div>'}
    ${d.done.length ? `<h3 class="muc">30 ngày qua</h3><div class="list">${d.done.map(o => `<div class="item">
        <div class="grow"><b>${esc(o.member)}</b> · ngón ${o.finger + 1}
          ${o.status === 'restored' ? '<span class="badge warn">đã khôi phục</span>' : `<span class="badge">${LY[o.why] || o.why}</span>`}
          <div class="dim">${esc(o.who || '?')} ${LY[o.why] || ''} ${ngayGio(o.created_at)}${o.reviewer ? ` · ${o.status === 'restored' ? 'khôi phục' : 'xem'}: ${esc(o.reviewer)}${o.reviewed_at ? ' ' + ngayGio(o.reviewed_at) : ''}` : ''}</div></div>
        ${o.status !== 'restored' ? `<button class="btn ghost nho" data-act="fpKhoiPhuc" data-id="${o.id}">↩ Khôi phục</button>` : ''}
      </div>`).join('')}</div>` : ''}
  </div>`;
},

/* ---------------- hội viên: thêm / sửa thông tin ---------------- */
memberEdit(m, dup){
  const moi = !m.id;
  /* Máy quầy không đổi tên / số / mã vân tay của hồ sơ đã có — ô nào còn
     trống thì vẫn điền được. Máy chủ cũng chặn. */
  const khoa = !moi && !API.isManager();
  return `<div class="wrap">
    <button class="lui" data-act="${moi ? 'tab' : 'memBack'}" data-id="members">‹ ${moi ? 'Hội viên' : esc(m.name)}</button>
    <h2 style="margin-bottom:14px">${moi ? 'Hội viên mới' : 'Sửa thông tin'}</h2>
    <form id="memForm" class="hep">
      <div class="field"><label>Họ tên${khoa ? ' <span class="dim">🔒</span>' : ''}</label>
        <input name="name" value="${esc(m.name || '')}" required autocomplete="off" ${khoa ? 'readonly class="khoa"' : ''}></div>
      <div class="field"><label>Số điện thoại${khoa && m.phone ? ' <span class="dim">🔒</span>' : ''}</label>
        ${khoa && m.phone
          ? `<input type="tel" value="${esc(m.phone)}" readonly class="khoa">`
          : m.phone_hidden
          ? `<input name="phone" type="tel" inputmode="numeric" value="" autocomplete="off" placeholder="${esc(m.phone)} — để trống là giữ số cũ">
             <p class="dim" style="margin:4px 0 0">Số đã được che. Chỉ gõ khi cần đổi sang số mới.</p>`
          : `<input name="phone" type="tel" inputmode="numeric" value="${esc(m.phone || '')}" autocomplete="off">`}</div>
      <div class="field"><label>Mã trên máy vân tay <span class="dim">${khoa && m.fp_code ? '🔒' : '(nếu có)'}</span></label>
        <input name="fp_code" inputmode="numeric" value="${esc(m.fp_code || '')}" autocomplete="off" ${khoa && m.fp_code ? 'readonly class="khoa"' : ''}></div>
      ${khoa ? '<p class="dim" style="margin:-4px 0 12px">🔒 Đổi họ tên, số điện thoại hay mã vân tay của khách cần quản lý.</p>' : ''}
      <div class="field"><label>Ghi chú</label>
        <input name="note" value="${esc(m.note || '')}" autocomplete="off"></div>
      ${dup ? `<div class="card canh">
          <b>Số này đã có hồ sơ: ${esc(dup.name)}</b>
          <p class="dim" style="margin:4px 0 10px">Một người hai hồ sơ thì gia hạn một nơi, tra ra nơi kia là "hết hạn".</p>
          <div class="row" style="flex-wrap:wrap"><button type="button" class="btn pri nho" data-act="memOpen" data-id="${dup.id}">Mở hồ sơ đó</button>
            <button type="button" class="btn ghost nho" data-act="memForce">Đúng là người khác — vẫn lưu</button></div>
        </div>` : ''}
      <button class="btn pri" type="submit">${moi ? 'Lưu & đăng ký gói ›' : 'Lưu'}</button>
      ${moi ? '<button class="btn ghost" type="button" data-act="memChiLuu" style="margin-top:8px">Chỉ lưu hồ sơ, chưa đóng tiền</button>' : ''}
    </form>
  </div>`;
},

/* ---------------- đăng ký / gia hạn gói ---------------- */
renew(m, packs, rn, groups, daTap){
  const ds = packs.filter(p => p.kind === 'goi');
  const g = ds.find(p => p.id === rn.pid);
  const ql = API.isManager();
  /* Gói giá khách mới: khách đã từng đăng ký thì máy quầy không chọn được.
     Máy chủ còn kiểm thêm số điện thoại, trùng tên — đây chỉ để khỏi bấm. */
  const camMoi = p => p.new_only && daTap && !ql;
  const noiTiep = m.left != null && m.left > 0;
  /* Lùi về lần tập quá hạn đầu tiên — trừ khi lùi về đó thì gói hết hạn ngay
     hôm nay (vé 1 buổi, lần quá hạn đã lâu): tính từ hôm nay. Máy chủ tính
     y như vậy. */
  const tuQuaHan = !noiTiep && m.od && m.od.first && (!g || congNgay(m.od.first, g.days) > homNay()) ? m.od.first : '';
  const tuDong = noiTiep ? m.end_date : tuQuaHan || homNay();
  const start = (ql && rn.start) || tuDong;
  /* Gói HSSV mà thẻ chưa duyệt / chưa chờ duyệt thì phải chụp thẻ. */
  const tt = (m.student || {}).status || '';
  const canChup = g && g.hssv && !['ok', 'pending'].includes(tt);
  const thieuAnh = canChup && !rn.card && !rn.zalo && !ql;
  const gia = ql && rn.price != null ? rn.price : (g ? g.price : 0);
  const nut = p => `<button class="${p.id === rn.pid ? 'on' : ''}${camMoi(p) ? ' khoa' : ''}" data-act="pickPack" data-id="${p.id}"
        ${camMoi(p) ? 'disabled title="Khách đã từng đăng ký — không áp dụng giá khách mới"' : ''}>
        <b>${esc(p.name)}</b>
        <span>${p.price ? tienK(p.price) : '<em>chưa có giá</em>'}</span>
        <i>${p.days} ngày${p.days_text ? ' · ' + esc(p.days_text) : ''}</i>
        ${p.new_only ? `<small class="kmoi">${camMoi(p) ? '🔒 chỉ khách mới' : '🆕 khách mới · 1 lần'}</small>` : ''}
      </button>`;
  /* Gói xếp theo mục (khách thường, HSSV…), đúng thứ tự chủ đã kéo. */
  const nhom = (groups || []).map(x => ({ten: x.name, ds: ds.filter(p => p.grp === x.name)})).filter(x => x.ds.length);
  const le = ds.filter(p => !nhom.some(x => x.ds.includes(p)));
  if (le.length) nhom.push({ten: 'Khác', ds: le});
  const khongGia = !ql && g && !g.price;

  return `<div class="wrap">
    <button class="lui" data-act="memBack">‹ ${esc(m.name)}</button>
    <h2>${noiTiep ? 'Gia hạn gói' : 'Đăng ký gói'}</h2>
    <p class="dim" style="margin:2px 0 14px">${esc(m.name)}${m.end_date ? ' · hạn hiện tại ' + ngayDep(m.end_date) : ''}</p>

    ${nhom.length > 1 ? nhom.map(x => x.ds.every(camMoi)
        /* Cả nhóm khách này không mua được (giá khách mới) thì gấp lại — đừng
           bắt cuộn qua 8 ô xám mới tới chỗ thu tiền. */
        ? `<details class="goikhoa"><summary>🔒 ${esc(x.ten)} <span class="dim">· khách này đã từng đăng ký</span></summary><div class="goi">${x.ds.map(nut).join('')}</div></details>`
        : `<h4 class="goinhom">${esc(x.ten)}</h4><div class="goi">${x.ds.map(nut).join('')}</div>`).join('')
      : `<div class="goi">${ds.map(nut).join('')}</div>`}

    <div class="card" style="margin-top:12px">
      <div class="hai">
        <div class="field"><label>Bắt đầu từ</label>
          <input type="date" id="rnStart" value="${esc(start)}" data-tu="${esc(tuDong)}" ${ql ? '' : 'disabled'}></div>
        <div class="field"><label>Hết hạn</label>
          <div class="hetngay" id="rnEnd">${g ? ngayDep(congNgay(start, g.days)) : '—'}</div></div>
      </div>
      <p class="dim" style="margin:-4px 0 12px">${noiTiep
        ? 'Đang còn hạn nên nối tiếp ngay sau ngày hết hạn cũ — gia hạn sớm không mất ngày nào.'
        : tuQuaHan ? `<b style="color:var(--warn)">Khách đã tập quá hạn từ ${ngayDep(m.od.first)} (${m.od.n} lần)</b> — gói tính từ ngày đó.`
        : 'Hết hạn = ngày bắt đầu + số ngày của gói.'}</p>

      <div class="field"><label>Số tiền khách đóng</label>
        <input id="rnPrice" inputmode="numeric" value="${oTien(gia)}" ${ql ? 'placeholder="gõ 265 là 265.000đ"'
          : 'readonly class="khoa" placeholder="chưa có giá"'}></div>
      ${ql ? '' : `<p class="dim" style="margin:-4px 0 12px">🔒 Giá và ngày bắt đầu theo bảng giá của quán.
        Giảm giá, khuyến mãi hay nhập bù ngày cũ thì nhờ quản lý.</p>`}

      <div class="field"><label>Ghi chú <span class="dim">(không bắt buộc)</span></label>
        <input id="rnNote" value="${esc(rn.note || '')}" placeholder="${ql ? 'giảm giá, khuyến mãi…' : 'ghi chú cho quản lý…'}" autocomplete="off"></div>
    </div>

    ${g && g.new_only ? `<div class="card kmoicard">
        <b>🆕 Giá khách mới — mỗi người một lần</b>
        <p class="dim">${ql ? 'Bạn là quản lý nên bán được cho mọi khách. Máy quầy chỉ bán được cho người chưa từng đăng ký (lượt gói tập thử không tính), có số điện thoại thật chưa nằm ở hồ sơ nào khác, không trùng tên hội viên cũ.'
          : 'Chỉ bán cho người đăng ký lần đầu (khách mới tập thử 1 buổi vẫn được), hồ sơ phải có số điện thoại thật của khách. Khách cũ, trùng số hay trùng tên hội viên cũ thì máy sẽ chặn — cần thì nhờ quản lý.'}</p>
      </div>` : ''}

    ${g && g.hssv ? `<div class="card hssvchup">
        <b>🎓 Gói học sinh / sinh viên</b>
        ${tt === 'ok' ? `<p class="dim">Thẻ đã duyệt, hiệu lực tới ${ngayDep(m.student.until)} — không cần chụp lại.</p>`
        : tt === 'pending' ? '<p class="dim">Thẻ đã gửi, đang chờ quản lý duyệt — bán giá HSSV được.</p>'
        : `<p class="dim">${tt === 'rejected' ? '<b style="color:var(--bad)">Thẻ lần trước bị từ chối.</b> ' : tt === 'expired' ? 'Thẻ cũ đã hết hiệu lực. ' : ''}Cần ảnh thẻ học sinh / sinh viên
            của khách (thấy rõ tên, ảnh, hạn thẻ). Khách tập luôn, quản lý duyệt sau.${ql ? ' Bạn là quản lý — đã xem thẻ tận mắt thì bỏ qua cũng được.' : ''}</p>
          <div id="camBox">${rn.card ? `<img class="anhthe" src="${rn.card}" alt="Ảnh thẻ">
              <button class="btn ghost nho" data-act="camXoa">Chụp lại</button>`
            : rn.zalo ? `<div class="zalothe">📨 <b>Đã gửi ảnh thẻ vào nhóm Zalo</b> — nhớ ghi kèm tên <b>${esc(m.name)}</b> để chủ biết ảnh của ai.
                <div class="row" style="gap:8px;margin-top:8px;flex-wrap:wrap"><button class="btn ghost nho" data-act="zaloChep">📋 Chép tên khách</button>
                <button class="btn ghost nho" data-act="camXoa">Đổi cách gửi</button></div></div>`
            : `<div class="row" style="flex-wrap:wrap;gap:8px">
                <button class="btn" data-act="zaloGui">📨 Gửi ảnh qua nhóm Zalo</button>
                <button class="btn ghost" data-act="camMo">📷 Chụp trong app</button>
                <label class="btn ghost">🖼 Chọn ảnh có sẵn<input type="file" id="camFile" accept="image/*" hidden></label></div>`}</div>`}
      </div>` : ''}

    <div class="rnthu${g ? ' co' : ''}">
      ${g ? `<div class="rntom"><b>${esc(g.name)}</b><span class="dim">hết hạn <b id="rnEnd2">${ngayDep(congNgay(start, g.days))}</b></span></div>
        <div class="seg${gia && !rn.method ? ' cho' : ''}">
          <button data-act="pickPay" data-m="cash" class="${rn.method === 'cash' ? 'on' : ''}">💵 Tiền mặt</button>
          <button data-act="pickPay" data-m="transfer" class="${rn.method === 'transfer' ? 'on' : ''}">🏦 Chuyển khoản</button>
        </div>` : ''}
      <button class="btn pri" data-act="rnSave" id="rnBtn" ${!g || khongGia || thieuAnh ? 'disabled data-khoa="1"' : gia && !rn.method ? 'disabled' : ''}>
        ${khongGia ? 'Gói này chưa có giá — nhờ quản lý đặt giá' : thieuAnh ? 'Gửi ảnh thẻ HSSV trước rồi mới lưu'
          : g ? Views.chuThu(gia, rn.method) : 'Chọn một gói ở trên'}</button>
    </div>
  </div>`;
},

/* Chữ trên nút thu tiền gói. Không bật sẵn "Tiền mặt" nữa: từ 30/11 tới 18/12
   có 163 lượt đăng ký thì 17 lượt phải sửa lại tiền mặt / chuyển khoản. */
chuThu(gia, pt){
  return !gia ? 'Lưu — không thu tiền' : pt ? `Thu ${dong(gia)} & lưu` : 'Khách trả tiền mặt hay chuyển khoản?';
},

/* ---------------- dịch vụ thêm: bảo lưu, cộng dồn, tặng buổi ---------------- */
addon(m, packs, dv){
  const ds = packs.filter(p => p.kind !== 'goi');
  const g = ds.find(p => p.id === dv.pid);
  const nay = homNay();
  const days = dv.days != null ? dv.days : (g ? g.days : 0);
  const ql = API.isManager();
  const gia = ql && dv.price != null ? dv.price : (g ? g.price : 0);
  const het = m.end_date || '';

  return `<div class="wrap">
    <button class="lui" data-act="memBack">‹ ${esc(m.name)}</button>
    <h2>Dịch vụ thêm</h2>
    <p class="dim" style="margin:2px 0 14px">${esc(m.name)} · ${het ? 'hạn hiện tại ' + ngayDep(het) : 'chưa có gói'}</p>

    ${ds.length ? `<div class="goi">${ds.map(p => `<button class="${p.id === dv.pid ? 'on' : ''}" data-act="pickDv" data-id="${p.id}">
        <b>${esc(p.name)}</b>
        <span>${p.price ? tienK(p.price) : 'miễn phí'}</span>
        <i>${LOAI_DV[p.kind]}${p.days ? ' · ' + p.days + ' ngày' : ''}</i>
      </button>`).join('')}</div>`
    : '<div class="card trong"><p class="muted" style="margin:0">Chưa có dịch vụ nào. Quản lý thêm ở Thêm → Gói tập & dịch vụ.</p></div>'}

    ${g ? `<div class="card" style="margin-top:12px">
      ${g.kind === 'baoluu' ? `<div class="hai">
          <div class="field"><label>Nghỉ từ ngày</label><input type="date" id="dvFrom" value="${esc(dv.from || nay)}"></div>
          <div class="field"><label>Nghỉ bao nhiêu ngày</label><input id="dvDays" inputmode="tel" value="${days || ''}"></div>
        </div>`
      : `<div class="field"><label>Cộng thêm bao nhiêu ngày</label>
          <input id="dvDays" inputmode="tel" value="${days || ''}" placeholder="ví dụ 7, hoặc 31+7"></div>`}
      <div class="ketqua" id="dvKq"></div>
      <div class="field" style="margin-top:12px"><label>Phí dịch vụ</label>
        <input id="dvPrice" inputmode="numeric" value="${oTien(gia)}" ${ql ? 'placeholder="để trống = miễn phí"'
          : 'readonly class="khoa" placeholder="miễn phí"'}></div>
      <div class="seg" style="margin-bottom:12px">
        <button data-act="dvPay" data-m="cash" class="${dv.method === 'cash' ? 'on' : ''}">💵 Tiền mặt</button>
        <button data-act="dvPay" data-m="transfer" class="${dv.method === 'transfer' ? 'on' : ''}">🏦 Chuyển khoản</button>
      </div>
      <div class="field"><label>Lý do / ghi chú</label>
        <input id="dvNote" value="${esc(dv.note || '')}" autocomplete="off"
               placeholder="${g.kind === 'baoluu' ? 'ốm, đi công tác…' : 'chuyển từ thẻ cũ, khuyến mãi…'}"></div>
    </div>
    <button class="btn pri" data-act="dvSave" id="dvBtn">Lưu ${esc(g.name.toLowerCase())}</button>` : ''}
  </div>`;
},

/* Sao lưu: danh sách bản đã có, tải về máy, sao lưu ngay. */
saoLuu(r){
  const mb = n => (n / 1048576).toLocaleString('vi-VN', {maximumFractionDigits: 1}) + ' MB';
  const ten = b => `${ngayDep(b.date)}${/-\d{4}\.sqlite/.test(b.name) ? ' · ' + b.name.slice(-14, -12) + ':' + b.name.slice(-12, -10) + ' (bấm tay)' : ''}`;
  return `<div class="wrap">
    <button class="lui" data-act="tab" data-id="more">‹ Thêm</button>
    <h2>Sao lưu dữ liệu</h2>
    <p class="dim" style="margin:2px 0 12px">Máy chủ tự chụp một bản <b>toàn bộ dữ liệu</b> mỗi ngày (sau 2 giờ sáng, lúc có người mở app đầu tiên).
      Giữ bản 7 ngày gần nhất, bản Chủ nhật 5 tuần, bản ngày 1 mỗi tháng 6 tháng.
      Thỉnh thoảng bạn nên <b>tải một bản về máy / Google Drive</b> — phòng cả khi máy chủ gặp sự cố.</p>
    ${r.error ? `<div class="card" style="border-color:var(--bad)"><b style="color:var(--bad)">Lần sao lưu gần nhất bị lỗi</b>
      <div class="dim">${esc(r.error)}</div></div>` : ''}
    <div class="card"><div class="row"><div class="grow"><b>Dữ liệu hiện tại: ${mb(r.db_size)}</b>
      <div class="dim">${r.last ? 'Bản tự động gần nhất: ' + ngayDep(r.last) : 'Chưa có bản tự động nào'}</div></div>
      <button class="btn pri nho" data-act="slNgay">💾 Sao lưu ngay</button></div></div>
    <div class="list">${r.rows.length ? r.rows.map(b => `<div class="item"><div class="grow"><b>${ten(b)}</b>
        <div class="dim">${mb(b.size)} · tạo lúc ${ngayGio(b.at)}</div></div>
        <button class="btn ghost nho" data-act="slTai" data-n="${esc(b.name)}">⬇ Tải về</button></div>`).join('')
      : '<div class="item"><span class="muted">Chưa có bản sao lưu nào.</span></div>'}</div>
    <p class="dim" style="margin-top:12px">File tải về (.sqlite.gz) chứa hết số điện thoại, ảnh, vân tay khách — cất chỗ riêng, đừng gửi ai.
      Cần khôi phục thì gửi file cho người sửa app.</p>
  </div>`;
},

/* Nút lấy vân tay — chỉ hiện ở máy có chương trình vân tay đang chạy.
   Chưa có mẫu thì ai cũng lấy được. Lấy lại (đè mẫu cũ): chủ / quản lý thoải
   mái; máy quầy có giới hạn mỗi ngày, mẫu cũ vào thùng chờ quản lý xem. */
nutVanTay(d){
  const ql = d.can_manage, fp = d.fps || [];
  const co = n => fp.some(f => f.finger === n);
  if (!VanTay.duocDung()) return '';
  if (!VanTay.san()) return '<div class="dim" style="margin-top:4px">Lấy vân tay: mở chương trình vân tay ở máy quầy</div>';
  const con = ql ? 99 : (d.fp_retake_left || 0);
  const layLai = n => con > 0 ? `<button class="btn ghost nho" data-act="fpLay" data-f="${n}" data-lai="1">🖐 Lấy lại ngón ${n + 1}</button>` : '';
  const nut = [];
  if (!co(0)) nut.push('<button class="btn pri nho" data-act="fpLay" data-f="0">🖐 Lấy vân tay</button>');
  else nut.push(layLai(0));
  if (co(0) && !co(1)) nut.push('<button class="btn ghost nho" data-act="fpLay" data-f="1">➕ Thêm ngón 2</button>');
  else if (co(1)) nut.push(layLai(1));
  const ghi = !ql && fp.length ? `<div class="dim" style="margin-top:4px">${con > 0
      ? `Lấy lại vân tay: còn ${con} lượt hôm nay · mẫu cũ được giữ, quản lý sẽ xem lại.`
      : 'Hết lượt lấy lại vân tay hôm nay — nhờ chủ / quản lý.'}</div>` : '';
  return (nut.some(Boolean) ? `<div class="row nutanh">${nut.join('')}</div>` : '') + ghi;
},

/* Màn "Máy vân tay": chương trình quầy có chạy không, bao nhiêu mẫu,
   lần quét gần nhất. Chủ / quản lý bật / tắt vân tay cho máy đang dùng. */
vanTay(){
  const tt = VanTay.tt, c = VanTay.cuoi, quay = API.user.role === 'counter';
  const bat = quay || VanTay.batTrenMayNay();
  return `<div class="wrap">
    <button class="lui" data-act="tab" data-id="more">‹ Thêm</button>
    <h2>Máy vân tay</h2>
    ${quay ? '' : `<button class="bat${bat ? ' on' : ''}" data-act="vtBat" style="margin:8px 0 12px">
        <span class="hop">${bat ? '✓' : ''}</span>
        <span class="grow"><b>Máy này có đầu đọc vân tay</b>
          <span class="dim">bật trên máy tính quầy (hoặc máy tính có cắm đầu đọc). Máy quầy tự bật.</span></span></button>`}
    ${!bat ? '' : `<div class="card">
      ${!tt ? `<b style="color:var(--bad)">Chưa thấy chương trình vân tay</b>
          <p class="dim" style="margin:4px 0 0">Mở biểu tượng <b>"Máy vân tay quầy"</b> ngoài màn hình máy tính (cài một lần bằng file CAI DAT.bat).
          Nếu trình duyệt hỏi <b>"cho phép truy cập thiết bị trong mạng cục bộ"</b> thì bấm <b>Cho phép</b>.</p>`
        : !tt.may ? `<b style="color:var(--bad)">Chương trình đang chạy nhưng không thấy đầu đọc</b>
          <p class="dim" style="margin:4px 0 0">Kiểm tra dây USB đầu đọc, và tắt piGym (hai phần mềm không dùng chung đầu đọc cùng lúc được).</p>`
        : `<b style="color:var(--ok)">✓ Sẵn sàng — khách đặt tay là nhận</b>
          <div class="dim" style="margin-top:4px">${(tt.mau || 0).toLocaleString('vi-VN')} mẫu vân tay${tt.active ? ` · so trước ${tt.active} mẫu khách còn hạn${tt.uu2 > tt.active ? `, rồi ${tt.uu2 - tt.active} mẫu hết hạn trong 3 tháng, cuối cùng khách cũ` : ''}` : ''} · chương trình bản ${esc(tt.ban || '')}</div>`}
    </div>
    ${c ? `<div class="card"><b>Lần quét gần nhất</b> <span class="dim">· ${gioPhut(Math.round(c.luc / 1000))}</span>
      <div class="dim" style="margin-top:4px">${c.ok ? `Khớp: ${esc(c.ten || '#' + c.member_id)} · so ${c.ms_so} ms (mẫu thứ ${c.vi_tri + 1})`
        : `Không khớp ai · đã so ${(c.mau || 0).toLocaleString('vi-VN')} mẫu trong ${c.ms_so} ms`} · chất lượng ảnh ${c.chat || '?'}</div></div>` : ''}
    ${tt && tt.may ? '<button class="btn ghost" data-act="vtNap">↻ Tải lại mẫu vân tay</button>' : ''}`}
  </div>`;
},

/* Ảnh chân dung + mẫu vân tay trong hồ sơ. Chưa có ảnh thì ai cũng chụp
   được; có rồi thì chỉ chủ / quản lý đổi (máy chủ cũng chặn). */
anhVt(d){
  const ql = d.can_manage, fp = d.fps || [], coAnh = !!d.photo;
  const nguon = s => s === 'pigym' ? 'từ piGym' : 'lấy ở quầy';
  return `<div class="card anhvt">
    <div class="anhvt-dau">
      ${coAnh ? `<img class="anhkh" src="${esc(d.photo)}" alt="Ảnh khách">` : '<div class="anhkh trong">🙂</div>'}
      <div class="grow">
        <div><b>🖐 Vân tay:</b> ${fp.length ? fp.map(f => `ngón ${f.finger + 1} <span class="dim">(${nguon(f.source)})</span>${ql
            ? ` <button class="xoa nho" data-act="fpDel" data-f="${f.finger}" title="Xoá mẫu vân tay này">×</button>` : ''}`).join(' · ')
          : '<span class="dim">chưa có</span>'}</div>
        ${Views.nutVanTay(d)}
        <div style="margin-top:4px"><b>📷 Ảnh:</b> ${coAnh
          ? `<span class="dim">${nguon(d.photo_src)}${d.photo_src === 'app' && d.photo_at ? ' · ' + ngayGio(d.photo_at) : ''}</span>`
          : '<span class="dim">chưa có</span>'}</div>
        <div class="row nutanh">
            <button class="btn ghost nho" data-act="anhMo">📷 ${coAnh ? 'Chụp lại' : 'Chụp ảnh'}</button>
            <label class="btn ghost nho">🖼 Chọn ảnh<input type="file" id="anhFile" accept="image/*" hidden></label>
            ${coAnh && ql ? '<button class="btn ghost nho" data-act="anhXoa" style="color:var(--bad)">Xoá ảnh</button>' : ''}
            ${ql && d.photo_old ? '<button class="btn ghost nho" data-act="anhCu" title="Lấy lại ảnh trước khi bị xoá / chụp đè">↩ Lấy lại ảnh cũ</button>' : ''}
          </div>
      </div>
    </div>
    <div id="anhCam"></div>
  </div>`;
},

/* ---------------- nhập danh sách cũ ---------------- */
memImport(kq, pg){
  const tt = r => r.error ? `<span class="badge${r.exists ? '' : ' bad'}">${esc(r.error)}</span>`
              : r.exists ? '<span class="badge warn">cập nhật hạn</span>' : '<span class="badge on">thêm mới</span>';
  return `<div class="wrap wide">
    <button class="lui" data-act="tab" data-id="members">‹ Hội viên</button>
    <h2>Nhập hội viên</h2>
    ${Views.pigym(pg)}
    <h3 style="margin:22px 0 0">Dán từ Excel</h3>
    <p class="dim" style="margin:4px 0 12px">Bôi đen các dòng trong Excel / Google Sheet → Chép → dán vào ô dưới.
      Cần có <b>tên</b>; nên có <b>số điện thoại</b> và <b>ngày hết hạn</b> (dạng 02/12/2026). Thứ tự cột thế nào cũng được.
      Số ngắn vài chữ số được hiểu là mã vân tay.</p>
    <textarea id="impText" class="dan" placeholder="Nguyễn Văn A	0912345678	02/12/2026	1 tháng"></textarea>
    <button class="btn" data-act="impPreview" style="margin:10px 0 14px">Xem trước</button>
    ${kq ? `<div class="card">
        <b>${kq.saved ? 'Đã nhập xong' : 'Sẽ nhập'}: ${kq.add} người mới · ${kq.update} người cập nhật hạn · ${kq.skip} dòng bỏ qua</b>
        <p class="dim" style="margin:4px 0 0">Người đã có (trùng số điện thoại) chỉ được cập nhật khi hạn trong danh sách MỚI hơn hạn đang có.
          Gói nhập vào không tính vào doanh thu hay két — tiền đó đã thu từ trước.</p>
      </div>
      <div class="tblwrap card" style="padding:0"><table>
        <thead><tr><th>Tên</th><th>SĐT</th><th>Vân tay</th><th>Hết hạn</th><th>Gói</th><th></th></tr></thead>
        <tbody>${kq.rows.map(r => `<tr><td>${esc(r.name)}</td><td>${esc(r.phone)}</td><td>${esc(r.fp_code)}</td>
          <td>${ngayDep(r.end_date)}</td><td>${esc(r.package)}</td><td>${tt(r)}</td></tr>`).join('')}</tbody>
      </table></div>
      ${!kq.saved && (kq.add + kq.update) ? `<button class="btn pri" data-act="impSave">Nhập ${kq.add + kq.update} người</button>` : ''}` : ''}
  </div>`;
},

/* Chuyển từ piGym: chọn file .json đã dựng từ báo cáo xuất của piGym. */
pigym(pg){
  pg = pg || {};
  const k = pg.kq;
  return `<div class="card pgcard">
    <b>Chuyển từ phần mềm piGym</b>
    <p class="dim" style="margin:4px 0 10px">Chọn file <b>pigym-nhap.json</b> (dựng từ báo cáo khách hàng + khách hàng – dịch vụ của piGym).
      Mỗi khách vào kèm cả lịch sử gói; mã khách piGym thành mã vân tay. Nhập lại lần hai không bị trùng.<br>
      Hoặc file <b>pigym-vantay-anh.json</b>: mẫu vân tay + ảnh chân dung của khách, ghép theo mã piGym.
      Khách đã có vân tay / ảnh trên app thì giữ nguyên, không đè.</p>
    ${pg.busy ? `<p><b>${esc(pg.busy)}</b></p>` : `<label class="btn ghost">📂 Chọn file piGym<input type="file" id="pgFile" accept=".json,application/json" hidden></label>`}
    ${pg.err ? `<p class="bad" style="margin-top:8px">${esc(pg.err)}</p>` : ''}
    ${Views.pigymCat(pg.cat)}
    ${Views.pigymVt(pg)}
    ${k ? `<div style="margin-top:12px">
        <b>Khách — ${k.saved ? (pg.err ? 'nhập dở, đã vào' : 'đã nhập xong') : 'sẽ nhập'}: ${k.add} khách mới · ${k.merge} gộp vào khách đã có${pg.full
          ? ` · ${k.upd} khách cập nhật gói · ${k.skip} đã khớp piGym` : ` · ${k.skip} bỏ qua (đã nhập rồi)`}</b>
        ${pg.full && (k.upd || k.keep) ? `<div class="dim">Cập nhật theo đúng mã khách piGym: thêm ${k.ms_add} lượt gói, bỏ ${k.ms_del} lượt lần trước ghép nhầm
          (ghép theo tên). Gói bán trên web không đụng tới.${k.keep ? ` ${k.keep} khách quản lý đã sửa gói tay trên web — giữ nguyên.` : ''}</div>` : ''}
        ${(k.changed || []).length ? `<div class="tblwrap" style="margin-top:8px"><table>
          <thead><tr><th>Mã</th><th>Tên</th><th>Tập tới (hiện tại)</th><th>Sau cập nhật</th></tr></thead>
          <tbody>${k.changed.sort((a, b) => a.to < b.to ? 1 : -1).map(r => `<tr><td>${r.code}</td>
            <td><button class="lienket" data-act="memOpen" data-id="${r.id}">${esc(r.name)}</button></td>
            <td>${r.from ? ngayDep(congNgay(r.from, -1)) : '—'}</td><td><b>${r.to ? ngayDep(congNgay(r.to, -1)) : '—'}</b></td></tr>`).join('')}</tbody>
        </table></div><div class="dim" style="margin-top:4px">Khách còn hạn (trước hoặc sau) mà ngày hết hạn đổi — xem kỹ trước khi bấm nhập.</div>` : ''}
        <div class="dim">${k.ms} lượt gói · ${k.active} khách còn hạn${k.saved ? '' : ` · file làm ngày ${ngayDep(pg.made || '')}`}</div>
        <p class="dim" style="margin:4px 0 0">Gói nhập vào không tính vào doanh thu hay két — tiền đó piGym đã thu.
          Gộp = khách lễ tân đã tạo trên app, trùng cả số điện thoại lẫn tên.</p>
        ${k.rows.length ? `<div class="tblwrap" style="margin-top:8px"><table>
          <thead><tr><th>Mã</th><th>Tên</th><th>SĐT</th><th>Tập tới hết ngày</th><th>Lượt</th><th></th></tr></thead>
          <tbody>${k.rows.sort((a, b) => a.end_date < b.end_date ? -1 : 1).map(r => `<tr><td>${r.code}</td><td>${esc(r.name)}</td>
            <td>${esc(r.phone)}</td><td>${ngayDep(congNgay(r.end_date, -1))}</td><td>${r.n}</td>
            <td>${r.merge ? '<span class="badge warn">gộp</span>' : ''}</td></tr>`).join('')}</tbody>
        </table></div><div class="dim" style="margin-top:4px">Bảng chỉ liệt kê khách còn hạn. Ngày ở đây khớp cột NKT của piGym.</div>` : ''}
      </div>` : ''}
    ${(() => {
      if (!k || k.saved) return '';
      const c = pg.cat, coCat = c && !c.done && !c.saved && (c.packages.length + c.products.length);
      const viec = [k.add + k.merge ? `${k.add + k.merge} khách` : '', k.upd && !k.saved ? `cập nhật ${k.upd} khách` : '', coCat ? `${c.packages.length} gói` : '', coCat ? `${c.products.length} món hàng` : '']
        .filter(Boolean);
      return viec.length ? `<button class="btn pri" data-act="pgSave" style="margin-top:12px">Nhập ${viec.join(' + ')}</button>` : '';
    })()}
  </div>`;
},

/* Vân tay + ảnh từ piGym: kết quả xem trước / đã nhập. */
pigymVt(pg){
  const v = pg.vtKq;
  if (!v) return '';
  const xong = v.saved;
  return `<div style="margin-top:12px">
    <b>Vân tay — ${xong ? (pg.err ? 'nhập dở, đã vào' : 'đã nhập') : 'sẽ nhập'}: ${v.fp_add} khách</b>
    <div class="dim">${v.fp_have} khách đã có vân tay (giữ nguyên) · ${v.fp_none} mẫu không tìm thấy khách${v.fp_bad ? ` · ${v.fp_bad} mẫu hỏng` : ''}</div>
    <b style="display:block;margin-top:8px">Ảnh chân dung — ${xong ? (pg.err ? 'nhập dở, đã vào' : 'đã nhập') : 'sẽ nhập'}: ${v.ph_add} khách</b>
    <div class="dim">${v.ph_have} khách đã có ảnh (giữ nguyên) · ${v.ph_none} ảnh không tìm thấy khách${v.ph_bad ? ` · ${v.ph_bad} ảnh hỏng` : ''}</div>
    ${v.none.length ? `<div class="dim" style="margin-top:4px">Mã piGym chưa có trên app (ví dụ): ${v.none.slice(0, 15).join(', ')}
      — nhập file pigym-nhap.json mới, hoặc gõ mã vân tay vào hồ sơ khách rồi nhập lại file này.</div>` : ''}
    ${!xong && v.fp_add + v.ph_add ? `<button class="btn pri" data-act="pgVtSave" style="margin-top:12px">
      Nhập ${v.fp_add} vân tay + ${v.ph_add} ảnh</button>` : ''}
  </div>`;
},

/* Gói tập + hàng hoá đi kèm file piGym. */
pigymCat(c){
  if (!c) return '';
  if (c.done) return `<p class="dim" style="margin-top:12px">Gói tập và hàng hoá đã nhập từ piGym ngày ${ngayDep(c.done)} — lần này chỉ nhập khách.</p>`;
  const ten = {goi: '', baoluu: 'bảo lưu', congngay: 'cộng ngày'};
  const moi = r => r.new ? '<span class="badge on">mới</span>' : '<span class="badge warn">sửa theo piGym</span>';
  return `<div style="margin-top:12px">
    <b>Gói tập & dịch vụ — ${c.saved ? 'đã nhập' : 'sẽ nhập'}: ${c.pk_add} mới · ${c.pk_upd} sửa theo piGym</b>
    ${c.pk_hide.length ? `<div class="dim">Ẩn gói mẫu chưa bán lần nào: ${c.pk_hide.map(esc).join(', ')} (vào Gói tập bật lại được)</div>` : ''}
    <div class="tblwrap" style="margin-top:6px"><table>
      <thead><tr><th>Gói</th><th>Mục</th><th>Số ngày</th><th>Giá</th><th></th></tr></thead>
      <tbody>${c.packages.map(r => `<tr><td>${esc(r.name)}</td><td>${esc(r.grp || ten[r.kind])}</td>
        <td>${r.days || 'gõ lúc bán'}</td><td>${r.price ? dong(r.price) : '—'}</td><td>${moi(r)}</td></tr>`).join('')}</tbody>
    </table></div>
    <b style="display:block;margin-top:12px">Hàng hoá — ${c.saved ? 'đã nhập' : 'sẽ nhập'}: ${c.pr_add} món mới · ${c.pr_upd} món sửa giá + tồn kho</b>
    <div class="tblwrap" style="margin-top:6px"><table>
      <thead><tr><th>Món</th><th>Mục</th><th>Giá bán</th><th>Tồn kho</th><th></th></tr></thead>
      <tbody>${c.products.map(r => `<tr><td>${esc(r.name)}</td><td>${esc(r.category)}</td><td>${dong(r.price)}</td>
        <td>${r.stock}${r.old_stock !== null && r.old_stock !== r.stock ? ` <span class="dim">(đang ${r.old_stock})</span>` : ''}</td><td>${moi(r)}</td></tr>`).join('')}</tbody>
    </table></div>
    <div class="dim" style="margin-top:4px">Món hết hàng (tồn 0) không bắt đếm lúc giao ca; nhập hàng về thì bật lại ở màn Hàng hoá.</div>
  </div>`;
},

/* ---------------- quầy ---------------- */
/* Trên điện thoại: một cột, theo thứ tự lễ tân cần nhìn (ca → két → hàng →
   giỏ). Trên máy tính: hàng bên trái, két + giỏ bên phải dính theo khi cuộn
   — bấm món bên trái là thấy tiền nhảy bên phải, không phải cuộn đi tìm. */
pos(d, products, cat){
  const k = d.drawer;
  const ban = products.filter(p => p.sell);
  /* Máy chủ đã xếp món theo thứ tự mục, nên lấy tên mục theo thứ tự gặp. */
  const nhom = [...new Set(ban.map(p => p.category))];
  const nhan = k.received;
  const caMo = (d.shifts || []).find(c => c.can_open);
  /* Chưa ai nhận ca thì máy quầy chưa bán được (máy chủ cũng chặn). Chủ /
     quản lý không bị khoá. */
  const khoa = !nhan && !API.isManager();
  const o = p => `<button data-act="posAdd" data-id="${p.id}"${p.stock <= 0 ? ' class="hethang"' : ''}>
      <b>${esc(p.name)}</b><span>${p.price ? tienK(p.price) : '<em>chưa có giá</em>'}</span>
      <i class="${p.stock <= 0 ? 'het' : p.stock <= 3 ? 'it' : ''}">còn ${p.stock}</i>
      <u class="sl" data-sl="${p.id}" hidden></u>
    </button>`;
  /* "Tất cả" vẫn chia theo mục, mỗi mục một khối nhỏ có tên — nhìn vào là
     biết nước ở đâu, găng tay ở đâu, khỏi dò cả lưới. */
  const hang = cat ? `<div class="sp">${ban.filter(p => p.category === cat).map(o).join('')}</div>`
    : nhom.length > 1 ? nhom.map(n => { const ds = ban.filter(p => p.category === n);
        return `<div class="spnhom"><h4>${esc(n)} <span>${ds.length}</span></h4><div class="sp">${ds.map(o).join('')}</div></div>`; }).join('')
    : `<div class="sp">${ban.map(o).join('')}</div>`;

  return `<div class="wrap wide">
    <div class="row" style="margin-bottom:12px">
      <h2 class="grow">Quầy</h2>
      ${nhan ? '' : '<button class="btn nho" data-act="gcMo" data-m="open">Nhận ca</button>'}
      <button class="btn ${nhan ? 'pri ' : ''}nho" data-act="gcMo" data-m="close">Chốt ca</button>
    </div>
    ${VanTay.duocDung() ? '<div id="vtKhung"></div>' : ''}

    ${d.test_until ? `<div class="card canh qtthe row" style="gap:10px"><span class="grow">🧪 <b>Đang chế độ thử</b> tới ${gioPhut(d.test_until)} —
        không chặn giờ ca, chấm công không cần ở quán.</span>
        ${API.isManager() ? '<button class="btn nho" data-act="thuTat">Tắt</button>' : ''}</div>` : ''}
    <div class="posgrid">
      <div class="cot cot2">
        ${nhan ? `<div class="card catt ok">
            <span class="grow">Ca <b>${esc(nhan.shift_name)}</b> · ${esc(nhan.who || '')} nhận lúc ${gioPhut(nhan.at)}</span>
            ${nhan.cash_diff || nhan.item_diff
              ? `<span class="badge warn">nhận có lệch</span>` : '<span class="badge on">khớp</span>'}
          </div>`
        : `<button class="card catt chua" data-act="gcMo" data-m="open">
            <span class="grow"><b>${caMo ? 'Chưa nhận ca ' + esc(caMo.name) : 'Chưa nhận ca'}</b><span class="dim">${caMo || !(d.shifts || []).length
              ? ((d.on_duty || []).length ? 'Đã chấm công vào: ' + d.on_duty.map(x => esc(x.name) + ' ' + gioPhut(x.since)).join(', ')
                 : 'Chưa ai chấm công vào ca — chấm công trên điện thoại trước rồi nhận ca ở đây.')
              : 'Ngoài giờ nhận ca — ' + d.shifts.map(c => 'ca ' + esc(c.name) + ' ' + gioCa(c)).join(', ') + '.'}</span></span>
            <span class="badge warn">Nhận ca ›</span>
          </button>`}

        <div class="card ket">
          <div class="dim">Tiền mặt trong két (máy tính)</div>
          <div class="ketso">${dong(k.expected_cash)}</div>
          <div class="dim">Ca này: thu tiền mặt ${dong(k.sales_cash + k.member_cash + (k.debt_cash || 0))} · chuyển khoản ${dong(k.transfer)}
            ${k.income_cash ? ' · thu vào ' + dong(k.income_cash) : ''}${k.expense_cash ? ' · chi ' + dong(k.expense_cash) : ''}${k.debt_sale ? ' · 📒 ghi nợ ' + dong(k.debt_sale) : ''}${k.free_n ? ` · 🎁 không thu ${k.free_n} món` : ''}</div>
          ${k.last_close && k.last_close.rut ? `<div class="mdinh"><span>Tiền mặc định</span><b>${dong(k.opening_cash + (k.adjust_cash || 0))}</b>
              <span class="dim">${esc(k.last_close.who || '')} để lại ${ngayGio(k.last_close.closed_at)}${k.adjust_cash ? ' · đã chỉnh ' + soDau(k.adjust_cash) : ''}</span></div>` : ''}
          ${API.isManager() ? `<div class="row" style="gap:8px;flex-wrap:wrap;margin-top:10px">
              ${!nhan ? `<button class="btn nho" data-act="tab" data-id="rutKet">💵 Rút két cuối ngày ›</button>` : ''}
              <button class="btn nho ghost" data-act="dcMo">✏️ Chỉnh tiền đầu ca</button></div>
            ${App.moDc ? Views.dcKet(k) : ''}` : ''}
        </div>

        ${Views.demNhanh(App.demTo || {}, k.expected_cash, !!nhan, App.demMo)}

        <div id="cart"></div>

        <details class="card chi" ${App.moChi ? 'open' : ''} ${khoa ? 'hidden' : ''}>
          <summary data-act="chiMo">± Chi ra / Thu vào két</summary>
          <div class="seg" style="margin-top:10px">
            <button data-act="chiLoai" data-v="chi" class="${App.chiLoai === 'thu' ? '' : 'on'}">− Chi ra</button>
            <button data-act="chiLoai" data-v="thu" class="${App.chiLoai === 'thu' ? 'on' : ''}">+ Thu vào</button>
          </div>
          <div class="hai" style="margin-top:10px">
            <div class="field"><label>Số tiền</label><div class="otien"><input id="chiTien" inputmode="numeric" placeholder="20 = 20.000"></div>
              <div id="chiXem" class="dim" style="margin-top:4px"></div></div>
            <div class="field"><label>${App.chiLoai === 'thu' ? 'Tiền ở đâu ra' : 'Chi cho việc gì'}</label>
              <input id="chiLyDo" placeholder="${App.chiLoai === 'thu' ? 'chủ bỏ thêm tiền lẻ, khách gửi lại…' : 'mua đá, nước lau sàn…'}" autocomplete="off"></div>
          </div>
          <button class="btn" data-act="chiLuu">${App.chiLoai === 'thu' ? 'Ghi khoản thu vào' : 'Ghi khoản chi'}</button>
        </details>
        ${API.isManager() && !d.test_until ? `<div class="card thumode">
          <div class="grow"><b>🧪 Thử quy trình</b><div class="dim">Bỏ chặn giờ ca và GPS trong 2 tiếng để giả lập vào ca → nhận ca → chốt ca → ra ca.</div></div>
          <button class="btn nho" data-act="thuBat">Bật</button></div>` : ''}
      </div>

      <div class="cot cot1${khoa ? ' khoaban' : ''}">
        ${khoa ? `<button class="card canh qtthe khoatin" data-act="gcMo" data-m="open"><b>🔒 Nhận ca trước rồi mới bán</b>
            <span class="dim">Chưa ai giữ ca này — bấm vào đây để nhận ca.</span></button>` : ''}
        ${ban.length ? `
          ${nhom.length > 1 ? `<div class="chips">
            <button class="chip${!cat ? ' on' : ''}" data-act="posCat" data-c="">Tất cả</button>
            ${nhom.map(n => `<button class="chip${cat === n ? ' on' : ''}" data-act="posCat" data-c="${esc(n)}">${esc(n)}</button>`).join('')}
          </div>` : ''}
          ${hang}`
        : `<div class="card trong"><p class="muted" style="margin:0">Chưa có món nào để bán.
            ${API.isManager() ? '<button class="btn" data-act="tab" data-id="goods" style="margin-top:10px">Thêm hàng hoá ›</button>'
                              : 'Nhờ quản lý thêm hàng hoá.'}</p></div>`}
      </div>

      <div class="cot cot3">
        <h3 class="muc">Trong két ca này <span class="dim">· ${d.items.length} khoản</span></h3>
        ${Views.dsKet(d.items, true)}
        ${Views.nhamDs(d.voids, true)}
      </div>
    </div>
    <div id="gioNoi"></div>
  </div>`;
},

/* Bảng đếm tiền nhanh ở Quầy: đếm từng loại tờ (bấm +/− theo từng tờ
   cầm trên tay, hoặc gõ số tờ), máy cộng và so với số tiền máy tính —
   thay cho đếm xong ghi tay ra giấy rồi cộng nhẩm. Số đếm giữ lại trên
   máy này; bấm "Dùng số này" là mang sang màn nhận / chốt ca. */
demNhanh(to, phaiCo, nhan, mo){
  const tong = tongTo(to);
  return `<details class="card demnhanh" id="demNhanh" ${mo ? 'open' : ''}>
    <summary><b>🧮 Đếm tiền trong két</b><span class="dim" id="dnTom">${tong ? dong(tong) : 'đếm từng loại tờ'}</span></summary>
    <div class="dnbang">${MENH_GIA.map(v => { const n = parseInt(to[v], 10) || 0;
      return `<div class="dndong">
        <span class="mg">${tienK(v)}</span>
        <button class="nutsl" data-act="dnCong" data-v="${v}" data-d="-1" aria-label="Bớt một tờ">−</button>
        <input class="dnso" data-v="${v}" inputmode="numeric" value="${n || ''}" placeholder="0" aria-label="Số tờ ${tienK(v)}">
        <button class="nutsl" data-act="dnCong" data-v="${v}" data-d="1" aria-label="Thêm một tờ">+</button>
        <b class="dntt" data-tt="${v}">${n ? dong(n * v) : ''}</b>
      </div>`; }).join('')}</div>
    <div class="kebang dnket">
      <div class="kdong tong"><span>Đếm được</span><b id="dnTong">${dong(tong)}</b></div>
      <div class="kdong"><span>Máy tính — phải có</span><b>${dong(phaiCo)}</b></div>
      <div class="kdong"><span>Chênh lệch</span><span id="dnLech">${tong ? lechTien(tong - phaiCo) : '—'}</span></div>
    </div>
    <div class="row" style="gap:8px;flex-wrap:wrap">
      <button class="btn ghost nho" data-act="dnXoa">Xoá hết</button>
      <button class="btn pri grow" data-act="dnDung">${nhan ? 'Dùng số này để chốt ca ›' : 'Dùng số này để nhận ca ›'}</button>
    </div>
  </details>`;
},

/* Danh sách các khoản trong một két — dùng ở quầy và ở biên bản chốt.
   Hai cách xem: theo giờ (mới nhất trên cùng) hoặc theo mục (bán hàng, gói
   tập, trả nợ, chi — mỗi mục có tổng). pg = biên bản đã đối chiếu piGym:
   gói nào lễ tân chưa thấy bên piGym thì gắn cờ. xoaChi = ca đã chốt, chủ
   vẫn gỡ được dòng chi / thu ghi bù không còn đi với khoản nào (hồ sơ khách
   đăng ký thử đã xoá…) — số đếm két của ca đó giữ nguyên. */
dsKet(items, xoaDuoc, pg, xoaChi){
  if (!items.length) return '<div class="list"><div class="item"><span class="muted">Chưa có khoản nào.</span></div></div>';
  if (App.ketXem === undefined){ try{ App.ketXem = localStorage.getItem('ketXem') || 'gio'; }catch(e){ App.ketXem = 'gio'; } }
  const theoMuc = App.ketXem === 'muc';
  const nut = `<div class="seg ketxem">
      <button data-act="ketXem" data-v="gio" class="${theoMuc ? '' : 'on'}">🕒 Theo giờ</button>
      <button data-act="ketXem" data-v="muc" class="${theoMuc ? 'on' : ''}">🗂 Theo mục</button></div>`;
  const loai = {sale: '🥤', member: '🎫', expense: '−', income: '+', adjust: '✏️', check: '🔁', debtpay: '📒'};
  const tien = r => r.method === 'debt' && r.type === 'sale'
    ? `<span class="tienkh ghino">${dong(r.amount)}<i>chưa thu</i></span>`
    : r.method === 'free' ? `<span class="tienkh mien">0đ<i>trị giá ${dong(r.value)}</i></span>`
    : r.type === 'check' || r.type === 'adjust'
    ? (r.amount ? `<span class="tienkh ${r.amount < 0 ? 'am' : ''}">${r.amount > 0 ? '+' : '−'}${dong(Math.abs(r.amount))}</span>` : '')
    : `<span class="tienkh ${r.amount < 0 ? 'am' : ''}">${r.amount < 0 ? '−' + dong(-r.amount) : dong(r.amount)}</span>`;
  const dong1 = r => `<div class="item${r.type === 'check' ? ' nhanca' : ''}">
      <span class="loai">${r.method === 'free' ? '🎁' : loai[r.type]}</span>
      <div class="grow">
        <b>${esc(r.what)}</b>
        <div class="dim">${gioPhut(r.at)} · ${esc(r.who || '')}${r.type === 'sale' || r.type === 'member' || r.type === 'debtpay' ? ' · ' + PT[r.method] : ''}
          ${nutDoiPt(xoaDuoc && r.type === 'member' && r.amount > 0 && (r.method === 'cash' || r.method === 'transfer'), r.id, r.method)}
          ${xoaDuoc && (r.type === 'sale' || r.type === 'debtpay') && r.amount > 0 && (r.method === 'cash' || r.method === 'transfer')
            ? `<button class="lienket nhamnut" data-act="ketPt" data-type="${r.type}" data-id="${r.id}" data-at="${r.at}" data-m="${r.method === 'cash' ? 'transfer' : 'cash'}">đổi sang ${r.method === 'cash' ? 'chuyển khoản' : 'tiền mặt'}</button>` : ''}
          ${xoaDuoc ? Views.nhamNut(r) : ''}
          ${pg && r.type === 'member' && !r.pg_ok ? '<span class="badge warn">chưa thấy trên piGym</span>' : ''}</div>
      </div>
      ${tien(r)}
      ${(xoaDuoc || (xoaChi && (r.type === 'expense' || r.type === 'income'))) && r.can_del ? `<button class="xoa" data-act="ketXoa" data-type="${r.type}" data-id="${r.id}" data-at="${r.at}" title="Huỷ khoản này">×</button>` : ''}
    </div>`;
  if (!theoMuc) return nut + `<div class="list">${items.map(dong1).join('')}</div>`;
  const MUC = [['adjust', '✏️ Chỉnh tiền đầu ca'], ['sale', '🥤 Bán hàng'], ['member', '🎫 Gói tập & dịch vụ'],
               ['debtpay', '📒 Khách trả nợ'], ['income', '+ Thu vào'], ['expense', '− Chi'], ['check', '🔁 Nhận ca']];
  return nut + MUC.map(([t, ten]) => {
    const ds = items.filter(r => r.type === t);
    if (!ds.length) return '';
    /* Tổng của mục: tiền thật vào / ra két (đơn ghi nợ chưa thu thì không cộng). */
    const thu = ds.filter(r => !(r.type === 'sale' && r.method === 'debt'));
    const tong = thu.reduce((a, r) => a + r.amount, 0);
    const ck = thu.filter(r => r.method === 'transfer').reduce((a, r) => a + r.amount, 0);
    return `<div class="ketmuc">
      <div class="ketmuchead"><b class="grow">${ten} <span class="dim">· ${ds.length}</span></b>
        ${t === 'check' ? '' : `<span class="tienkh ${tong < 0 ? 'am' : ''}">${tong < 0 ? '−' + dong(-tong) : (t === 'adjust' && tong > 0 ? '+' : '') + dong(tong)}</span>`}</div>
      ${ck && t !== 'expense' ? `<div class="dim ketmucck">trong đó chuyển khoản ${dong(ck)} · tiền mặt ${dong(tong - ck)}</div>` : ''}
      ${ds.length > thu.length ? `<div class="dim ketmucck">ghi nợ chưa thu ${dong(ds.filter(r => !thu.includes(r)).reduce((a, r) => a + r.amount, 0))} (không tính vào tổng)</div>` : ''}
      <div class="list">${ds.map(dong1).join('')}</div>
    </div>`;
  }).join('');
},

noDs(rows){
  if (!rows) return '<span class="dim">Đang tải…</span>';
  if (!rows.length) return '<span class="dim">Không có khách nào được ghi nợ khớp tên này. Chủ bật "Cho ghi nợ" trong hồ sơ khách.</span>';
  return rows.map(r => `<button class="slot" data-act="noChon" data-id="${r.id}">${esc(r.name)}
      <small>${r.debt ? 'nợ ' + tienK(r.debt) : 'không nợ'}${r.debt_limit ? ' / ' + tienK(r.debt_limit) : ''}${r.debt_ok ? '' : ' · chưa bật'}</small></button>`).join('');
},

gioHang(products, cart, method, no, noDs, ai, goiY){
  const dong1 = Object.keys(cart).map(id => {
    const p = products.find(x => x.id === Number(id));
    return p ? {p, sl: cart[id]} : null;
  }).filter(Boolean);
  if (!dong1.length) return '';
  const tong = dong1.reduce((s, x) => s + x.p.price * x.sl, 0);
  return `<div class="card gio">
    ${dong1.map(x => `<div class="gdong">
      <span class="grow">${esc(x.p.name)}</span>
      <button class="nutsl" data-act="posQty" data-id="${x.p.id}" data-d="-1">−</button>
      <b class="soluong">${x.sl}</b>
      <button class="nutsl" data-act="posQty" data-id="${x.p.id}" data-d="1">+</button>
      <span class="tienkh">${dong(x.p.price * x.sl)}</span>
    </div>`).join('')}
    ${method === 'debt' || method === 'free' ? `<div class="row giokieu"><b class="grow">${method === 'debt' ? '📒 Ghi nợ' : '🎁 Không thu tiền'}</b>
      <button class="lienket" data-act="posPay" data-m="cash">‹ Thu tiền như thường</button></div>`
    /* Hai nút thu thẳng: khách trả kiểu nào bấm kiểu đó là xong, không phải
       chọn trước rồi mới bấm Thu (gần nửa số đơn là chuyển khoản). */
    : `<div class="haithu">
        <button class="btn tm" data-act="posSell" data-m="cash"><small>💵 Tiền mặt</small>Thu ${dong(tong)}</button>
        <button class="btn pri" data-act="posSell" data-m="transfer"><small>🏦 Chuyển khoản</small>Thu ${dong(tong)}</button>
      </div>
      <div class="giophu">
        <button class="btn ghost nho" data-act="posClear">Bỏ hết</button>
        <button class="btn ghost nho" data-act="posPay" data-m="debt">📒 Ghi nợ</button>
        <button class="btn ghost nho" data-act="posPay" data-m="free">🎁 Không thu</button>
      </div>`}
    ${method === 'free' ? Views.mienGio(ai || '', goiY || []) : ''}
    ${method === 'debt' ? `<div class="nochon">${no
      ? `<div class="row" style="gap:8px"><span class="grow">Ghi nợ cho <b>${esc(no.name)}</b>
          <span class="dim">· đang nợ ${dong(no.debt)}${no.debt_limit ? ' / hạn mức ' + dong(no.debt_limit) : ''}</span></span>
          <button class="lienket" data-act="noBoChon">đổi khách</button></div>
        ${no.debt_limit && no.debt + tong > no.debt_limit ? `<p class="canhchu" style="margin:6px 0 0">Ghi thêm ${dong(tong)} là quá hạn mức ${dong(no.debt_limit)}.</p>` : ''}`
      : `<input id="noTim" class="o" placeholder="Gõ tên khách quen được ghi nợ…" autocomplete="off">
        <div class="slots" id="noDs">${Views.noDs(noDs)}</div>`}</div>` : ''}
    ${method === 'debt' ? `<button class="btn pri" data-act="posSell" ${no ? '' : 'disabled'}>${no ? `Ghi nợ ${dong(tong)}` : 'Chọn khách ghi nợ'}</button>`
      : method === 'free' ? `<button class="btn pri" data-act="posSell" ${ai ? '' : 'disabled'}>${esc(App.nutMien())}</button>` : ''}
  </div>`;
},

/* ---------------- giao ca: nhận ca / chốt ca ---------------- */

/* Dòng "chủ chỉnh tiền đầu ca" ở màn nhận ca / rút két. */
dongDc(k){
  return k.adjust_cash ? `<div class="kdong canh"><span>✏️ Chủ đã chỉnh tiền đầu ca</span><b>${soDau(k.adjust_cash)}</b></div>` : '';
},

/* Ô chỉnh tiền đầu ca (chủ / quản lý, làm từ xa được). Gõ số tiền đầu ca
   ĐÚNG — máy tự tính khoản chênh và ghi một dòng vào két. */
dcKet(k){
  /* Đã nhận ca thì số đầu ca là số người nhận đếm được (kể cả khoản lệch). */
  const cu = k.opening_cash + (k.adjust_cash || 0) + (k.open_adjust || 0);
  const r = k.received;
  const vi = [k.adjust_cash ? 'đã chỉnh ' + soDau(k.adjust_cash) : '', k.open_adjust ? 'lệch lúc nhận ca ' + soDau(k.open_adjust) : ''].filter(Boolean);
  return `<div class="dcket">
    <div class="kdong"><span>Tiền đầu ca đang tính${vi.length ? ` <span class="dim">(để lại ${dong(k.opening_cash)}, ${vi.join(', ')})</span>` : ''}</span><b>${dong(cu)}</b></div>
    <div class="field"><label>Tiền đầu ca đúng là</label>
      <div class="otien"><input id="dcTien" class="sotien" inputmode="numeric" placeholder="gõ 510 là 510.000" data-cu="${cu}"></div></div>
    <div class="field"><label>Lý do <span class="dim">(không bắt buộc)</span></label>
      <input id="dcLyDo" placeholder="đã kiểm, lệch tiền lẻ…" autocomplete="off"></div>
    <div id="dcLech" class="dim" style="margin:-4px 0 10px"></div>
    ${r ? `<p class="canhchu" style="margin:0 0 10px">Ca ${esc(r.shift_name)} đang do ${esc(r.who || '')} giữ — chỉnh bây giờ thì
      số phải có lúc chốt ca này đổi theo.</p>` : `<p class="dim" style="margin:0 0 10px">Người nhận ca sau sẽ đếm theo số mới.</p>`}
    <div class="row" style="gap:8px">
      <button class="btn ghost nho" data-act="dcMo">Thôi</button>
      <button class="btn pri grow" data-act="dcLuu" data-cu="${cu}">Lưu tiền đầu ca</button>
    </div>
  </div>`;
},

/* Bảng cộng trừ của két, dùng chung cho màn chốt và biên bản đã chốt. */
bangKet(k){
  const d = (ten, so, cls) => `<div class="kdong ${cls || ''}"><span>${ten}</span><b>${so}</b></div>`;
  return `<div class="card kebang">
    ${d('Tiền đầu ca (ca trước để lại)', dong(k.opening_cash))}
    ${k.adjust_cash ? d('✏️ Chủ chỉnh tiền đầu ca', soDau(k.adjust_cash), 'canh') : ''}
    ${k.open_adjust ? d('± Lệch lúc nhận ca', (k.open_adjust > 0 ? '+' : '−') + dong(Math.abs(k.open_adjust)), 'canh') : ''}
    ${d('+ Bán hàng, tiền mặt', dong(k.sales_cash))}
    ${d('+ Gói tập & dịch vụ, tiền mặt', dong(k.member_cash))}
    ${k.debt_cash ? d('+ Khách trả nợ, tiền mặt', dong(k.debt_cash)) : ''}
    ${k.income_cash ? d('+ Thu vào két (ngoài bán hàng)', dong(k.income_cash)) : ''}
    ${d('− Chi từ két', dong(k.expense_cash))}
    ${d('= Tiền mặt phải có', dong(k.expected_cash), 'tong')}
    ${d('Chuyển khoản — đối chiếu app ngân hàng', dong(k.sales_transfer + k.member_transfer + (k.debt_transfer || 0)), 'ck')}
    ${k.debt_sale ? d('📒 Bán ghi nợ — chưa thu tiền, không có trong két', dong(k.debt_sale)) : ''}
    ${k.free_n ? d(`🎁 Không thu tiền — ${k.free_n} món, không có trong két`, 'trị giá ' + dong(k.free_value)) : ''}
    ${k.void_n ? d(`🙋 Đã báo nhầm ${k.void_n} khoản — bỏ ra, không tính`, dong(k.void_sum)) : ''}
  </div>`;
},

/* Ba bước, mỗi bước một việc: đếm tiền → đếm hàng → xác nhận. Gộp hết vào
   một trang dài thì người ta kéo xuống bấm nút luôn, bỏ qua phần đếm. */
giaoCa(d, gc){
  const k = d.drawer, mo = gc.mode === 'open';
  const nguoi = dsNguoi(d, gc);
  if (mo && !nguoi.length) return `<div class="wrap">
    <button class="lui" data-act="tab" data-id="pos">‹ Quầy</button>
    <h2 style="margin-bottom:12px">Nhận ca</h2>
    <div class="card canh qtthe"><b>Chưa ai chấm công vào ca</b>
      <p class="dim">Người làm ca này mở app trên <b>điện thoại</b>, bấm <b>VÀO CA</b> trước. Xong bấm “Tải lại” ở đây,
        tên người đó sẽ hiện ra để chọn.</p>
      <button class="btn pri" data-act="reload">Tải lại</button></div>
  </div>`;
  const hang = d.count_items || [];
  const buoc = Views.buocGiaoCa(d, gc);
  const sau = n => (buoc.find(([m]) => m > n) || [4])[0];
  const truoc = n => (buoc.filter(([m]) => m < n).pop() || [1])[0];
  const tenBuoc = n => ({2: 'đếm hàng', 3: 'đối chiếu piGym', 4: 'xác nhận'})[n];
  const s = gc.step;
  const pgDs = d.pigym || [];
  const pgThieu = pgDs.filter(r => !gc.pg[r.id]);
  const pgSo = (gc.pgSo || '').trim();
  const pgLech = !mo && d.pg_check && pgSo !== '' && Number(pgSo) !== pgDs.length;
  const dem = doiTien(gc.dem);
  const lech = dem - k.expected_cash;
  const dsLech = hang.filter(p => gc.hang[p.id] !== undefined && gc.hang[p.id] !== '' && Number(gc.hang[p.id]) !== p.stock);
  /* Tiền mặc định: tối qua quản lý rút két, để lại một khoản — người nhận
     ca sáng đếm lại đúng khoản đó. Chưa rút (lần chốt trước là một ca của
     ngày cũ) thì két còn nguyên tiền ca đó để lại, báo cho người nhận biết. */
  const dsCa = d.shifts || [];
  const lc = k.last_close;
  const caDau = mo && lc && lc.rut;
  const chuaRut = mo && lc && !lc.rut && ngayVN(new Date(lc.closed_at * 1000)) < homNay();
  const caCuoi = !mo && !gc.mid && dsCa.length && gc.ca === dsCa[dsCa.length - 1].id;

  let than = '';
  if (s === 1) than = `
    ${caDau ? `<div class="card mdbox">
        <b>Đếm tiền mặc định trong két</b>
        <p class="dim" style="margin:4px 0 0">${esc(lc.who || 'Quản lý')} rút két lúc ${ngayGio(lc.closed_at)}, để lại
          <b>${dong(k.opening_cash + (k.adjust_cash || 0))}</b> làm tiền mặc định${k.adjust_cash ? ' (đã chỉnh lại)' : ''}. Đếm hết tiền trong két, gõ số đếm được bên dưới.</p>
      </div>` : chuaRut ? `<p class="canhchu">Lần chốt trước là ca ${esc(lc.shift_name || '?')} lúc ${ngayGio(lc.closed_at)} — quản lý chưa rút két,
        két còn nguyên ${dong(k.opening_cash)} ca đó để lại.</p>` : ''}
    ${mo ? `<div class="card kebang">
        ${lc ? `<div class="kdong"><span>${lc.rut ? 'Tiền mặc định · ' + esc(lc.who || '') + ' rút két' : 'Ca ' + esc(lc.shift_name || '?') + ' · ' + esc(lc.who || '') + ' chốt'} lúc ${ngayGio(lc.closed_at)}, để lại</span><b>${dong(k.opening_cash)}</b></div>`
                       : `<div class="kdong"><span>Chưa có ca nào chốt trước đó</span><b>${dong(k.opening_cash)}</b></div>`}
        ${Views.dongDc(k)}
        ${k.expected_cash !== k.opening_cash + (k.adjust_cash || 0) ? `<div class="kdong"><span>Thu / chi từ lúc đó tới giờ</span><b>${soDau(k.expected_cash - k.opening_cash - (k.adjust_cash || 0))}</b></div>` : ''}
        <div class="kdong tong"><span>Trong két phải có</span><b>${dong(k.expected_cash)}</b></div>
      </div>` : Views.bangKet(k)}
    ${Views.demTo(gc)}
    <div class="card">
      <div class="field"><label>${caDau ? 'Tiền mặc định đếm được trong két' : 'Tiền mặt đếm được trong két'}</label>
        <input id="gcDem" class="sotien" inputmode="numeric" value="${esc(gc.dem || '')}" placeholder="gõ 480 là 480.000đ"></div>
      <div id="gcLech" class="lech"></div>
    </div>
    <button class="btn pri" data-act="gcStep" data-s="${sau(1)}">Tiếp: ${tenBuoc(sau(1))} ›</button>`;

  if (s === 2){
    const nhom = {};
    hang.forEach(p => { const n = p.sell ? p.category : 'Đồ dùng của quán'; (nhom[n] = nhom[n] || []).push(p); });
    const conLai = hang.filter(p => gc.hang[p.id] === undefined || gc.hang[p.id] === '').length;
    /* Gọn một màn: máy tính chia 2 cột, mỗi món một ô có viền; nút
       Tiếp dính đáy màn hình; gõ xong nhấn Enter (hoặc bấm =) là nhảy sang
       món kế tiếp chưa đếm — khỏi cuộn lên cuộn xuống tìm ô. */
    than = `
      <p class="dim" style="margin:0 0 10px">Đếm từng món, gõ số thật rồi nhấn <b>Enter</b> sang món sau. Khớp với số máy thì bấm <b>=</b>.</p>
      <div class="card demluoi">${Object.keys(nhom).map(n => `
        <div class="demnhom"><b>${esc(n)}</b> <span class="dim">· ${nhom[n].length} món</span><span class="dim demcot">máy · đếm</span></div>
        ${nhom[n].map(p => {
          const v = gc.hang[p.id];
          const co = v !== undefined && v !== '';
          const l = co ? Number(v) - p.stock : 0;
          return `<div class="item demdong ${co ? (l ? 'lech' : 'khop') : ''}" data-id="${p.id}">
            <span class="grow"><b>${esc(p.name)}</b></span>
            <span class="may">${p.stock}</span>
            <button class="nutsl" data-act="gcKhop" data-id="${p.id}" title="Khớp số máy">=</button>
            <input class="o num demo" data-id="${p.id}" inputmode="numeric" value="${co ? esc(v) : ''}" placeholder="?">
            <span class="dl">${co ? (l ? (l > 0 ? '+' : '') + l : '✓') : ''}</span>
          </div>`;
        }).join('')}`).join('')}
      </div>
      <div class="row demthanh">
        <button class="btn ghost nho" data-act="gcStep" data-s="1">‹ Lại</button>
        <button class="btn ghost nho" data-act="gcKhopHet">Còn lại đều khớp</button>
        <button class="btn pri grow" data-act="gcStep" data-s="${sau(2)}" id="gcTiep">Tiếp: ${tenBuoc(sau(2))} ›${conLai ? ` <i class="con">còn ${conLai}</i>` : ''}</button>
      </div>`;
  }

  /* Đối chiếu piGym: máy vân tay cũ vẫn chạy song song, lễ tân phải nhập
     gói ở cả hai bên — hay quên một bên. Chiều app → piGym: tích từng gói
     đã thấy bên piGym. Chiều piGym → app: gõ số lượt piGym ghi trong ca. */
  if (s === 3){
    const LOAI = {goi: '', baoluu: 'bảo lưu', congngay: 'cộng ngày'};
    than = `
      <p class="dim" style="margin:0 0 10px">Mở <b>piGym</b>, xem các lượt đăng ký / gia hạn từ lúc nhận ca tới giờ.
        Gói nào dưới đây đã có bên piGym thì bấm <b>✓</b>. Chưa có thì nhập vào piGym trước rồi mới tích.</p>
      <div class="card grp" style="margin-bottom:12px">
        <div class="row grphead"><b class="grow">App ghi trong ca: ${pgDs.length} lượt</b>
          ${pgDs.length ? `<span class="dim">${pgDs.length - pgThieu.length}/${pgDs.length} đã thấy</span>` : ''}</div>
        <div class="list">${pgDs.length ? pgDs.map(r => `<div class="item pgdong ${gc.pg[r.id] ? 'khop' : ''}">
            <div class="grow"><b>${esc(r.member)}</b>
              <div class="dim">${esc(r.package)}${LOAI[r.kind] ? ' · ' + LOAI[r.kind] : ''} · ${r.price ? dong(r.price) + ' · ' + PT[r.method] : 'miễn phí'} · ${gioPhut(r.at)} · ${esc(r.who || '')}</div></div>
            <button class="nutpg ${gc.pg[r.id] ? 'on' : ''}" data-act="pgTich" data-id="${r.id}">${gc.pg[r.id] ? '✓ Có trên piGym' : 'Chưa tích'}</button>
          </div>`).join('') : '<div class="item"><span class="muted">Ca này app chưa ghi gói nào.</span></div>'}</div>
      </div>
      <div class="card">
        <div class="field" style="margin:0"><label>piGym ghi bao nhiêu lượt đăng ký / gia hạn trong ca?</label>
          <input id="gcPgSo" class="sotien" inputmode="numeric" value="${esc(gc.pgSo || '')}" placeholder="đếm trên piGym rồi gõ số"></div>
        <div id="gcPgLech" class="lech">${Views.pgLechTxt(pgSo, pgDs.length)}</div>
      </div>
      <div class="row" style="flex-wrap:wrap">
        <button class="btn ghost nho" data-act="gcStep" data-s="${truoc(3)}">‹ Lại</button>
        ${pgThieu.length > 1 ? '<button class="btn ghost nho" data-act="pgTichHet">Tích hết — đều có trên piGym</button>' : ''}
        <button class="btn pri grow" data-act="gcStep" data-s="4">Tiếp: xác nhận ›${pgThieu.length ? ` <i class="con">còn ${pgThieu.length}</i>` : ''}</button>
      </div>`;
  }

  if (s === 4){
    const can = lech !== 0 || dsLech.length || pgLech || (!mo && d.pg_check && pgThieu.length);
    than = `
      <div class="card kebang">
        <div class="kdong"><span>Tiền mặt phải có</span><b>${dong(k.expected_cash)}</b></div>
        <div class="kdong"><span>Đếm được</span><b>${dong(dem)}</b></div>
        <div class="kdong tong"><span>Chênh lệch</span>${lechTien(lech)}</div>
      </div>
      ${hang.length ? `<div class="card kebang">
        <div class="kdong tong"><span>Hàng & đồ dùng</span>${dsLech.length
          ? `<span class="badge warn">${dsLech.length} món lệch</span>` : '<span class="badge on">Khớp hết ✓</span>'}</div>
        ${dsLech.map(p => `<div class="kdong"><span>${esc(p.name)}</span><b>máy ${p.stock} · đếm ${esc(gc.hang[p.id])}
          (${Number(gc.hang[p.id]) - p.stock > 0 ? '+' : ''}${Number(gc.hang[p.id]) - p.stock})</b></div>`).join('')}
      </div>` : ''}
      ${mo ? '' : `${!d.pg_check ? '' : `<div class="card kebang">
        <div class="kdong tong"><span>Đối chiếu piGym</span>${!pgLech && !pgThieu.length
          ? '<span class="badge on">Khớp ✓</span>' : '<span class="badge warn">Có lệch</span>'}</div>
        <div class="kdong"><span>piGym ghi · app ghi</span><b>${esc(pgSo)} · ${pgDs.length} lượt</b></div>
        ${pgThieu.map(r => `<div class="kdong"><span>${esc(r.member)} · ${esc(r.package)}</span><b>chưa thấy trên piGym</b></div>`).join('')}
      </div>`}
      <div class="card kebang">
        <div class="kdong tong"><span>Để lại hết trong két</span><b>${dong(dem)}</b></div>
        <p class="dim" style="margin:6px 0 0">${gc.mid ? 'Người làm tiếp nhận ca, đếm lại đúng số này.'
          : caCuoi ? 'Cuối ngày quản lý đếm két, rút tiền và để lại tiền mặc định cho sáng mai.'
          : 'Ca sau nhận ca, đếm lại đúng số này.'}</p>
      </div>`}
      <div class="card">
        <div class="field" style="margin:0"><label>Ghi chú ${can ? '<b style="color:var(--warn)">— có lệch, ghi lý do</b>' : '<span class="dim">(không bắt buộc)</span>'}</label>
          <input id="gcNote" value="${esc(gc.note || '')}" autocomplete="off"
                 placeholder="${can ? (mo ? 'ví dụ: ca sáng báo đã đưa chủ 50k' : pgLech || (d.pg_check && pgThieu.length) ? 'ví dụ: piGym có khách X chưa nhập app…' : 'ví dụ: thối nhầm, khách nợ…') : ''}"></div>
      </div>
      <p class="dim" style="margin:0 0 10px">${mo
        ? 'Nhận ca xong, số đếm được thành số đầu ca của bạn. Lệch (nếu có) được ghi vào biên bản giao ca, không tính cho ca của bạn.'
        : 'Chốt xong, mọi khoản trong ca được khoá vào biên bản; ca sau bắt đầu từ số tiền để lại và số hàng vừa đếm.'}</p>
      <div class="row">
        <button class="btn ghost nho" data-act="gcStep" data-s="${truoc(4)}">‹ Lại</button>
        <button class="btn pri grow" data-act="gcLuu" id="gcBtn">${mo ? 'Xác nhận nhận ca' : gc.mid ? 'Bàn giao ca' : 'Chốt ca'}</button>
      </div>`;
  }

  return `<div class="wrap">
    <button class="lui" data-act="tab" data-id="pos">‹ Quầy</button>
    <h2 style="margin-bottom:12px">${mo ? 'Nhận ca' : gc.mid ? 'Bàn giao giữa ca' : 'Chốt ca'}</h2>
    ${!mo && k.received ? `<div class="card catt ok" style="margin-bottom:12px"><span class="grow">Chốt ca <b>${esc(k.received.shift_name)}</b>
        <span class="dim">${esc(k.received.who || '')} nhận ca lúc ${gioPhut(k.received.at)} — chốt đúng ca đã nhận</span></span></div>`
    : `<div class="seg" style="margin-bottom:12px">${d.shifts.map(c => {
        /* Nhận ca: chỉ bấm được ca đang trong giờ nhận. Tới chiều thì ca
           sáng mờ đi, không bấm nhầm được. */
        const khoa = mo && !c.can_open;
        return `<button data-act="gcCa" data-id="${c.id}" class="${c.id === gc.ca ? 'on' : ''}" ${khoa ? 'disabled' : ''}>
          Ca ${esc(c.name)}<small>${gioCa(c)}</small></button>`; }).join('')}</div>`}
    ${mo ? '' : `<div class="seg" style="margin-bottom:12px">
        <button data-act="gcMid" data-v="0" class="${gc.mid ? '' : 'on'}">Hết ca<small>nghỉ, ca sau nhận</small></button>
        <button data-act="gcMid" data-v="1" class="${gc.mid ? 'on warn' : ''}">Bàn giao giữa ca<small>người khác làm tiếp</small></button>
      </div>`}
    ${!mo && !k.received ? `<div class="card canh" style="padding:12px 14px">
        <b>Ca này chưa ai nhận ca.</b> <span class="dim">Vẫn chốt được, nhưng mọi lệch giữa hai ca sẽ tính hết cho ca này.</span></div>` : ''}
    <div class="card nguoi">
      <div class="dim">${mo ? 'Ai nhận ca?' : gc.mid ? 'Ai bàn giao?' : 'Ai chốt ca?'}</div>
      <div class="slots">${nguoi.map(x => `<button class="slot${x.id === gc.nguoi ? ' on' : ''}" data-act="gcNguoi" data-id="${x.id}">
          ${esc(x.name)}<small>${esc(x.ghi)}</small></button>`).join('')}</div>
      ${mo ? '<p class="dim" style="margin:6px 0 0">Chỉ hiện người đã bấm VÀO CA trên điện thoại.</p>' : ''}
    </div>
    <div class="buoc">${buoc.map(([n, t], i) => `<span class="${n === s ? 'on' : n < s ? 'xong' : ''}"><i>${i + 1}</i>${t}</span>`).join('')}</div>
    ${than}
  </div>`;
},

/* Các bước của màn nhận / chốt ca. Chốt (và bàn giao) có thêm bước đối
   chiếu piGym; nhận ca thì không. */
buocGiaoCa(d, gc){
  const b = [[1, 'Tiền mặt']];
  if ((d.count_items || []).length) b.push([2, 'Hàng & đồ dùng']);
  if (gc.mode !== 'open' && d.pg_check) b.push([3, 'piGym']);
  b.push([4, 'Xác nhận']);
  return b;
},

pgLechTxt(so, app){
  if (so === '') return '';
  const n = Number(so);
  if (!Number.isFinite(n) || n < 0) return '<span class="am">Gõ một con số.</span>';
  if (n === app) return '<span class="khop">✓ Khớp — piGym và app đều ' + app + ' lượt</span>';
  return n > app
    ? `<span class="am">piGym nhiều hơn app ${n - app} lượt</span> — có khách đăng ký bên piGym mà quên nhập app.
       Vào <b>Hội viên</b> đăng ký bổ sung (hoặc ghi lý do ở bước sau).`
    : `<span class="am">App nhiều hơn piGym ${app - n} lượt</span> — xem gói nào ở trên chưa có bên piGym rồi nhập vào piGym.`;
},

/* Ô đếm theo từng loại tờ — nhận / chốt ca và rút két dùng chung. */
demTo(gc){
  /* Mở sẵn: đếm theo tờ là cách đúng, gõ thẳng tổng là cách dễ sai. */
  return `<details class="card dem" open>
      <summary>Đếm theo từng loại tờ</summary>
      <div class="menh">${MENH_GIA.map(v => { const n = parseInt((gc.to || {})[v], 10) || 0;
        return `<label class="to1"><span class="mg">${tienK(v)}</span>
          <input class="to" data-v="${v}" inputmode="numeric" value="${esc((gc.to || {})[v] || '')}" placeholder="số tờ">
          <i class="tt" data-tt="${v}">${n ? '= ' + dong(n * v) : ''}</i></label>`; }).join('')}</div>
    </details>`;
},

/* Rút két cuối ngày (quản lý): nhân viên về hết thì đếm két, rút tiền mang
   về, để lại một khoản tuỳ ý — khoản đó là tiền mặc định sáng mai. */
rutKet(d, gc){
  const k = d.drawer, lc = k.last_close;
  const dau = `<button class="lui" data-act="tab" data-id="pos">‹ Quầy</button>
    <h2 style="margin-bottom:6px">Rút két cuối ngày</h2>`;
  if (k.received) return `<div class="wrap">${dau}
    <div class="card canh qtthe"><b>Ca ${esc(k.received.shift_name)} đang do ${esc(k.received.who || '')} giữ</b>
      <p class="dim">Chốt ca xong (để lại hết trong két) rồi mới rút két.</p>
      <button class="btn pri" data-act="gcMo" data-m="close">Chốt ca ›</button></div></div>`;
  const goiY = [];
  if (k.float_cash) goiY.push(`<button data-act="rutChon" data-v="${k.float_cash}">Như lần trước<small>${dong(k.float_cash)}</small></button>`);
  goiY.push(`<button data-act="rutChon" data-v="0">Rút hết<small>để lại 0đ</small></button>`);
  return `<div class="wrap">${dau}
    <p class="dim" style="margin:0 0 12px">Đếm lại két, rút tiền mang về, để lại một khoản làm <b>tiền mặc định</b> —
      sáng mai người nhận ca sáng đếm lại đúng khoản này.</p>
    <div class="card kebang">
      ${lc ? `<div class="kdong"><span>${lc.rut ? esc(lc.who || '') + ' rút két' : 'Ca ' + esc(lc.shift_name || '?') + ' · ' + esc(lc.who || '') + ' chốt'} lúc ${ngayGio(lc.closed_at)}, để lại</span><b>${dong(k.opening_cash)}</b></div>`
           : `<div class="kdong"><span>Chưa có lần chốt nào</span><b>${dong(k.opening_cash)}</b></div>`}
      ${Views.dongDc(k)}
      ${k.expected_cash !== k.opening_cash + (k.adjust_cash || 0) ? `<div class="kdong"><span>Thu / chi sau đó (chưa vào ca nào)</span><b>${soDau(k.expected_cash - k.opening_cash - (k.adjust_cash || 0))}</b></div>` : ''}
      <div class="kdong tong"><span>Trong két phải có</span><b>${dong(k.expected_cash)}</b></div>
    </div>
    ${lc && lc.rut ? `<p class="canhchu">Lần gần nhất đã là rút két (${ngayGio(lc.closed_at)}). Rút lại thì tính từ số tiền mặc định lần đó để lại.</p>` : ''}
    ${Views.demTo(gc)}
    <div class="card">
      <div class="field"><label>Tiền mặt đếm được trong két</label>
        <input id="gcDem" class="sotien" inputmode="numeric" value="${esc(gc.dem || '')}" placeholder="gõ 480 là 480.000đ"></div>
      <div id="gcLech" class="lech"></div>
    </div>
    <div class="card">
      <div class="field"><label>Để lại làm tiền mặc định sáng mai</label>
        <div class="seg" style="margin-bottom:8px">${goiY.join('')}</div>
        <input id="gcDe" class="sotien" inputmode="numeric" value="${esc(gc.de || '')}" placeholder="500 = 500.000đ"></div>
      <div class="kdong tong" style="border:0;padding:0"><span>Rút mang về</span><b id="rutRa">—</b></div>
    </div>
    <div class="card">
      <div class="field" style="margin:0"><label>Ghi chú <span class="dim">(có lệch thì ghi lý do)</span></label>
        <input id="gcNote" value="${esc(gc.note || '')}" autocomplete="off"></div>
    </div>
    <button class="btn pri" data-act="rutLuu">Rút két</button>
  </div>`;
},

gcDone(r){
  const mo = r.kind === 'open';
  return `<div class="wrap">
    <div class="card xong">
      <div style="font-size:40px">✓</div>
      <h2>${r.kind === 'rut' ? 'Đã rút két' : mo ? 'Đã nhận ca' : r.mid ? 'Đã bàn giao ca' : 'Đã chốt ca'} ${esc(r.shift_name || '')}</h2>
      ${r.mid ? '<p class="dim">Người làm tiếp bấm “Nhận ca” để đếm lại két rồi mới bán tiếp.</p>' : ''}
      <p>${lechTien(r.diff)} ${r.items.length ? `<span class="badge warn">${r.items.length} món lệch</span>` : ''}</p>
      <div class="kebang" style="text-align:left">
        <div class="kdong"><span>Phải có</span><b>${dong(r.expected_cash)}</b></div>
        <div class="kdong"><span>Đếm được</span><b>${dong(r.counted_cash)}</b></div>
        ${r.kind === 'rut' ? `<div class="kdong tong"><span>Rút mang về</span><b>${dong(r.counted_cash - r.handover_cash)}</b></div>
          <div class="kdong"><span>Để lại làm tiền mặc định sáng mai</span><b>${dong(r.handover_cash)}</b></div>`
        : mo ? '' : `<div class="kdong"><span>Để lại trong két</span><b>${dong(r.handover_cash)}</b></div>
          <div class="kdong ck"><span>Chuyển khoản trong ca</span><b>${dong(r.transfer)}</b></div>`}
        ${r.items.map(i => `<div class="kdong canh"><span>${esc(i.name)}</span><b>máy ${i.expected} · đếm ${i.counted}</b></div>`).join('')}
      </div>
    </div>
    ${r.kind === 'rut' ? '<button class="btn" data-act="tab" data-id="pos">Về quầy</button>'
    : mo ? `<button class="btn pri" data-act="tab" data-id="pos" style="margin-bottom:8px">Mở quầy bán hàng ›</button>
        ${!API.isManager() && API.user.role !== 'counter' ? '<button class="btn" data-act="tab" data-id="home">Về màn chấm công</button>' : ''}`
    : App.data.status && App.data.status.in_shift && (!r.who || r.who === API.user.name)
      ? `<button class="btn pri" data-act="punch" style="margin-bottom:8px">Chấm công ra ca ›</button>
         <button class="btn" data-act="tab" data-id="pos">Về quầy</button>`
      : `${r.who ? `<div class="card qtthe ok qtviec"><div class="qtso">4</div><div><b>${esc(r.who)} cầm điện thoại bấm RA CA</b>
          <p class="dim">Điện thoại của ${esc(r.who)} đã tự hiện nút RA CA.</p></div></div>` : ''}
        <button class="btn" data-act="tab" data-id="pos">Về quầy</button>`}
  </div>`;
},

/* ---------------- doanh thu (chủ) ---------------- */
/* Nút "Xem đủ …" dưới một danh sách đã gấp bớt. */
nutHet(tong, hien, ten){
  return tong > hien ? `<button class="btn ghost nho xemhet" data-act="xemHet">Xem đủ ${tong} ${ten} ▾</button>` : '';
},

revenue(d){
  const t = d.total;
  const ngay = d.days.slice().sort((a, b) => a.date < b.date ? 1 : -1);      /* mới nhất lên đầu */
  return `<div class="wrap wide">
    <div class="row" style="margin-bottom:12px">
      <h2 class="grow">Doanh thu</h2>
      <input type="month" id="month" class="thangchon" value="${esc(d.month)}">
    </div>
    <div class="stats">
      <div class="stat"><div class="n">${tienK(t.member + t.sale)}</div><div class="l">Tổng thu</div></div>
      <div class="stat"><div class="n">${tienK(t.member)}</div><div class="l">Gói tập · ${d.memberships} lượt · ${d.new_members} người mới</div></div>
      <div class="stat"><div class="n">${tienK(t.sale)}</div><div class="l">Bán hàng</div></div>
      <div class="stat"><div class="n">${tienK(t.expense)}</div><div class="l">Chi từ két</div></div>
    </div>
    <p class="dim" style="margin:-4px 0 12px">Tiền mặt ${dong(t.cash)} (đã trừ chi) · chuyển khoản ${dong(t.transfer)}
      ${t.debt || t.debtpay ? `<br>📒 Bán ghi nợ ${dong(t.debt)} (có trong "Bán hàng", chưa có tiền) · khách trả nợ ${dong(t.debtpay)} (đã tính vào tiền mặt / CK)` : ''}</p>
    ${d.debt_open ? `<button class="item" data-act="tab" data-id="debts" style="width:100%;text-align:left;margin-bottom:12px">
        <span class="grow">📒 Khách đang nợ tổng <b class="nodo">${dong(d.debt_open)}</b></span><span class="dim">Công nợ ›</span></button>` : ''}

    <h3 class="muc">Theo ngày</h3>
    <div class="tblwrap card theongay" style="padding:0"><table>
      <thead><tr><th>Ngày</th><th class="num">Gói tập</th><th class="num">Bán hàng</th><th class="num">Chi</th>
        <th class="num">Tiền mặt</th><th class="num">CK</th></tr></thead>
      <tbody>${d.days.length ? ngay.map((n, i) => `<tr${i < 10 ? '' : ' hidden'}><td>${thuCua(n.date)} ${ngayNgan(n.date)}</td>
        <td class="num">${tienK(n.member)}</td><td class="num">${tienK(n.sale)}</td>
        <td class="num">${n.expense ? tienK(n.expense) : ''}</td>
        <td class="num">${tienK(n.cash)}</td><td class="num">${tienK(n.transfer)}</td></tr>`).join('')
        : '<tr><td colspan="6" class="muted">Chưa có số liệu.</td></tr>'}</tbody>
    </table></div>
    ${Views.nutHet(ngay.length, 10, 'ngày')}

    <div class="row" style="margin:18px 0 8px"><h3 class="muc grow" style="margin:0">Giao ca</h3>
      <button class="btn ghost nho" data-act="cdMo">Xem theo ngày ›</button></div>
    <div class="list">${d.closes.length ? d.closes.map((c, i) => `<button class="item" data-act="closeOpen" data-id="${c.id}" style="width:100%;text-align:left"${i < 5 ? '' : ' hidden'}>
        <div class="grow"><b>${c.rut ? '💵 Rút két' : 'Ca ' + esc(c.shift_name || '?')} · ${thuCua(c.work_date)} ${ngayNgan(c.work_date)}</b>
          <div class="dim">${c.rut ? `${esc(c.who || '')} rút ${gioPhut(c.closed_at)} · mang về ${dong(c.counted_cash - c.handover_cash)} · để lại ${dong(c.handover_cash)}`
            : `${esc(c.who || '')} chốt ${gioPhut(c.closed_at)}${c.counted_cash !== c.handover_cash ? ' · nộp ' + dong(c.counted_cash - c.handover_cash) : ''}`}</div>
          <div class="dim">${c.rut ? 'rút két cuối ngày' : c.received
            ? `nhận ca: ${c.received.cash_diff || c.received.item_diff ? '<b style="color:var(--warn)">có lệch</b>' : 'khớp'}`
            : 'không nhận ca'}</div></div>
        <div class="dauhieu">${lechTien(c.diff, true)}${c.item_diff ? `<span class="badge warn">${c.item_diff} món</span>` : ''}</div>
        <span class="dim">›</span>
      </button>`).join('') : '<div class="item"><span class="muted">Tháng này chưa chốt ca nào.</span></div>'}</div>
    ${Views.nutHet(d.closes.length, 5, 'lần giao ca')}

    <h3 class="muc">Hàng bán được</h3>
    <div class="list">${d.products.length ? d.products.map((p, i) => `<div class="item"${i < 8 ? '' : ' hidden'}>
        <div class="grow"><b>${esc(p.name)}</b><div class="dim">${p.qty} cái</div></div>
        <div style="text-align:right"><b>${dong(p.revenue)}</b>
          <div class="dim">${p.profit == null ? 'chưa khai giá nhập' : 'lãi ' + dong(p.profit)}</div></div>
      </div>`).join('') : '<div class="item"><span class="muted">Chưa bán món nào.</span></div>'}</div>
    ${Views.nutHet(d.products.length, 8, 'món')}
    ${Views.mienThang(d.free)}
  </div>`;
},

/* Biên bản một ca: ai nhận, đếm ra sao; ai chốt, đếm ra sao; trong ca có gì. */
closeView(d){
  const c = d.close;
  const nhan = d.checks.find(x => x.kind === 'open');
  const chot = d.checks.find(x => x.kind === 'close');
  const bangDem = x => {
    const l = x.items.filter(i => i.expected !== i.counted);
    return `<div class="kdong"><span>Tiền: phải có ${dong(x.cash_expected)}, đếm ${dong(x.cash_counted)}</span>${lechTien(x.cash_counted - x.cash_expected, true)}</div>
      ${x.items.length ? (l.length ? l.map(i => `<div class="kdong canh"><span>${esc(i.name)}</span><b>máy ${i.expected} · đếm ${i.counted}</b></div>`).join('')
        : `<div class="kdong"><span>${x.items.length} món hàng & đồ dùng</span><span class="badge on">khớp</span></div>`) : ''}
      ${x.note ? `<p class="dim" style="margin:6px 0">Ghi chú: ${esc(x.note)}</p>` : ''}`;
  };
  return `<div class="wrap">
    ${App.closeBack === 'closeDay' ? '<button class="lui" data-act="tab" data-id="closeDay">‹ Lịch sử chốt ca</button>'
      : '<button class="lui" data-act="tab" data-id="revenue">‹ Doanh thu</button>'}
    <h2>${c.rut ? '💵 Rút két' : 'Ca ' + esc(c.shift_name || '?')} · ${thuCua(c.work_date)} ${ngayDep(c.work_date)}</h2>
    <p class="dim" style="margin:2px 0 12px">${c.opened_at ? 'từ ' + ngayGio(c.opened_at) + ' · ' : ''}${esc(c.who || '')} ${c.rut ? 'rút' : 'chốt'} lúc ${ngayGio(c.closed_at)}</p>
    ${c.rut ? `<div class="card kebang">
        <div class="kdong"><span>Két phải có · đếm được</span><b>${dong(c.expected_cash)} · ${dong(c.counted_cash)}</b></div>
        <div class="kdong"><span>Chênh lệch</span>${lechTien(c.diff, true)}</div>
        <div class="kdong tong"><span>Rút mang về</span><b>${dong(c.counted_cash - c.handover_cash)}</b></div>
        <div class="kdong"><span>Để lại làm tiền mặc định</span><b>${dong(c.handover_cash)}</b></div>
        ${c.note ? `<p class="dim" style="margin:6px 0">Ghi chú: ${esc(c.note)}</p>` : ''}
      </div>
      ${d.items.length ? `<h3 class="muc">Các khoản sau giờ (chưa vào ca nào)</h3>${Views.dsKet(d.items, false)}` : ''}
    </div>` : ''}${c.rut ? '' : `

    <h3 class="muc">1 · Nhận ca</h3>
    <div class="card kebang">${nhan ? `<div class="kdong"><span><b>${esc(nhan.who || '')}</b> nhận lúc ${ngayGio(nhan.at)}</span></div>${bangDem(nhan)}`
      : '<div class="kdong"><span class="muted">Ca này không ai nhận ca — lệch giữa hai ca tính hết vào lúc chốt.</span></div>'}</div>

    <h3 class="muc">2 · Tiền trong ca</h3>
    ${Views.bangKet(c)}

    <h3 class="muc">3 · Chốt ca</h3>
    <div class="card kebang">
      <div class="kdong"><span><b>${esc(c.who || '')}</b> chốt lúc ${ngayGio(c.closed_at)}</span></div>
      ${chot ? bangDem(chot) : `<div class="kdong"><span>Đếm được ${dong(c.counted_cash)}</span>${lechTien(c.diff, true)}</div>`}
      <div class="kdong"><span>Để lại két</span><b>${dong(c.handover_cash)}</b></div>
      ${c.counted_cash !== c.handover_cash ? `<div class="kdong tong"><span>Nộp lại chủ</span><b>${dong(c.counted_cash - c.handover_cash)}</b></div>` : ''}
      ${!chot && c.note ? `<p class="dim" style="margin:6px 0">Ghi chú: ${esc(c.note)}</p>` : ''}
    </div>

    ${c.pg_count >= 0 ? `<h3 class="muc">4 · Đối chiếu piGym</h3>
    <div class="card kebang">
      <div class="kdong tong"><span>piGym ghi · app ghi</span>${c.pg_count === c.pg_app && !d.items.some(r => r.type === 'member' && !r.pg_ok)
        ? `<span class="badge on">Khớp ✓ ${c.pg_app} lượt</span>` : `<span class="badge warn">piGym ${c.pg_count} · app ${c.pg_app}</span>`}</div>
      ${d.items.filter(r => r.type === 'member' && !r.pg_ok).map(r => `<div class="kdong"><span>${esc(r.what)}</span><b>chưa thấy trên piGym</b></div>`).join('')}
    </div>` : ''}

    <h3 class="muc">Các khoản trong ca</h3>
    ${Views.dsKet(d.items, false, c.pg_count >= 0, API.user.role === 'owner')}
    ${Views.nhamDs(d.voids)}
  </div>`}`;
},

/* ---------------- lịch sử chốt ca theo ngày (chủ) ---------------- */
/* Một ngày, cả hai ca: mỗi ca ai đăng ký gói gì, bán được gì, chi gì, đếm
   két ra sao. Để chủ xem lại khi có chuyện ("hôm thứ ba khách bảo đã đóng
   tiền rồi"), khỏi mở từng biên bản. */
closeDay(d){
  const tat = d.closes.concat(d.open ? [d.open] : []);
  const cong = f => tat.reduce((s, c) => s + f(c), 0);
  const tGoi = cong(c => c.member_cash + c.member_transfer);
  /* Kể cả hàng bán ghi nợ — cùng cách tính với Doanh thu và khung từng ca. */
  const tBan = cong(c => c.detail.products.reduce((s, x) => s + x.total, 0));
  const tChi = cong(c => c.expense_cash);
  const nGoi = cong(c => c.detail.memberships.filter(x => x.kind === 'goi').length);
  const nop  = d.closes.reduce((s, c) => s + c.counted_cash - c.handover_cash, 0);

  const phan = c => {
    const t = c.detail;
    const goiTien = t.memberships.reduce((s, x) => s + x.price, 0);
    const banTien = t.products.reduce((s, x) => s + x.total, 0);
    /* Mỗi mục một khung riêng, viền trái một màu: xanh dương gói tập, xanh
       lá bán hàng, đỏ chi — lướt qua là biết đang đọc phần nào. */
    const khung = (cls, ten, tom, dong1) => `<div class="ctphan ${cls}">
        <div class="ctmuc"><b>${ten}</b><span>${tom}</span></div>
        ${dong1 || '<div class="cttrong">không có</div>'}
      </div>`;
    return khung('c-goi', '🎫 Đăng ký & gia hạn', t.memberships.length ? t.memberships.length + ' lượt · ' + dong(goiTien) : '',
        t.memberships.map(x => `<button class="ctdong" data-act="memOpen" data-id="${x.member_id}">
          <span class="grow"><b>${esc(x.member)}</b> · ${esc(x.package_name)}${x.kind !== 'goi' ? ` (${x.days} ngày)` : ''}
            <i>${gioPhut(x.at)} · ${esc(x.who || '')}</i></span>
          <span class="tienkh">${dong(x.price)}<i>${x.method === 'transfer' ? 'CK' : 'TM'}</i></span></button>`).join(''))
      + khung('c-ban', '🥤 Bán hàng', t.sales_n ? t.sales_n + ' đơn · ' + dong(banTien) : '',
        t.products.map(x => `<div class="ctdong"><span class="grow">${esc(x.name)} <b>×${x.qty}</b>
          ${x.transfer ? `<i>CK ${dong(x.transfer)}</i>` : ''}${x.debt ? `<i>nợ ${dong(x.debt)}</i>` : ''}</span><span class="tienkh">${dong(x.total)}</span></div>`).join(''))
      + ((t.debt_sales || []).length || (t.debt_pays || []).length ? khung('c-no', '📒 Công nợ',
          [(t.debt_sales || []).length ? 'ghi nợ ' + dong(t.debt_sales.reduce((s, x) => s + x.amount, 0)) : '',
           (t.debt_pays || []).length ? 'thu nợ ' + dong(t.debt_pays.reduce((s, x) => s + x.amount, 0)) : ''].filter(Boolean).join(' · '),
          (t.debt_sales || []).map(x => `<button class="ctdong" data-act="memOpen" data-id="${x.member_id}"><span class="grow"><b>${esc(x.member)}</b> ghi nợ · ${esc(x.what)}
            <i>${gioPhut(x.at)} · ${esc(x.who || '')}</i></span><span class="tienkh">${dong(x.amount)}</span></button>`).join('')
          + (t.debt_pays || []).map(x => `<button class="ctdong" data-act="memOpen" data-id="${x.member_id}"><span class="grow"><b>${esc(x.member)}</b> trả nợ
            <i>${gioPhut(x.at)} · ${esc(x.who || '')}</i></span><span class="tienkh">${dong(x.amount)}<i>${x.method === 'transfer' ? 'CK' : 'TM'}</i></span></button>`).join('')) : '')
      + ((t.adjusts || []).length ? khung('c-no', '✏️ Chỉnh tiền đầu ca', soDau(t.adjusts.reduce((s, x) => s + x.amount, 0)),
        t.adjusts.map(x => `<div class="ctdong"><span class="grow">${esc(x.reason)} <i>${gioPhut(x.at)} · ${esc(x.who || '')}</i></span>
          <span class="tienkh ${x.amount < 0 ? 'am' : ''}">${soDau(x.amount)}</span></div>`).join('')) : '')
      + ((t.incomes || []).length ? khung('c-ban', '+ Thu vào két', dong(t.incomes.reduce((s, x) => s + x.amount, 0)),
        t.incomes.map(x => `<div class="ctdong"><span class="grow">${esc(x.reason)} <i>${gioPhut(x.at)} · ${esc(x.who || '')}</i></span>
          <span class="tienkh">+${dong(x.amount)}</span></div>`).join('')) : '')
      + (t.expenses.length ? khung('c-chi', '− Chi từ két', dong(t.expenses.reduce((s, x) => s + x.amount, 0)),
        t.expenses.map(x => `<div class="ctdong"><span class="grow">${esc(x.reason)} <i>${gioPhut(x.at)} · ${esc(x.who || '')}</i></span>
          <span class="tienkh am">−${dong(x.amount)}</span></div>`).join('')) : '')
      + ((t.free_sales || []).length ? khung('c-no', '🎁 Không thu tiền', 'trị giá ' + dong(t.free_sales.reduce((s, x) => s + x.value, 0)),
        t.free_sales.map(x => `<div class="ctdong"><span class="grow"><b>${esc(x.to)}</b> · ${esc(x.what)} <i>${gioPhut(x.at)} · ${esc(x.who || '')}</i></span>
          <span class="tienkh">0đ<i>trị giá ${dong(x.value)}</i></span></div>`).join('')) : '')
      + ((t.voids || []).length ? khung('c-chi', '🙋 Quầy báo nhầm', t.voids.length + ' khoản · không tính vào két',
        t.voids.map(x => `<div class="ctdong"><span class="grow"><span class="${x.status === 'back' ? '' : 'gach'}">${esc(x.what)}</span>
            <i>${gioPhut(x.at)} · ${esc(x.holder || '')} · ${esc(x.reason)}${x.status === 'pending' ? ' · chờ xem' : x.status === 'back' ? ' · đã trả về' : ' · đã đồng ý huỷ'}</i></span>
          <span class="tienkh">${dong(x.amount)}</span></div>`).join('')) : '');
  };

  const the = c => {
    if (c.rut) return `<div class="card ca1 rut">
      <div class="row ca1dau">
        <div class="grow"><h3 style="margin:0">💵 Rút két cuối ngày</h3>
          <div class="dim">${esc(c.who || '')} rút ${gioPhut(c.closed_at)}</div></div>
        <div class="dauhieu">${lechTien(c.diff, true)}</div>
      </div>
      ${c.detail.memberships.length || c.detail.sales_n || (c.detail.free_sales || []).length || (c.detail.voids || []).length || (c.detail.debt_pays || []).length || (c.detail.debt_sales || []).length || c.detail.expenses.length || (c.detail.incomes || []).length || (c.detail.adjusts || []).length ? phan(c) : ''}
      <div class="ctphan c-ket">
        <div class="ctmuc"><b>💵 Két</b><span></span></div>
        <div class="kdong"><span>Phải có · đếm được</span><b>${dong(c.expected_cash)} · ${dong(c.counted_cash)}</b></div>
        <div class="kdong tong"><span>Rút mang về</span><b>${dong(c.counted_cash - c.handover_cash)}</b></div>
        <div class="kdong"><span>Để lại làm tiền mặc định</span><b>${dong(c.handover_cash)}</b></div>
        ${c.note ? `<p class="dim" style="margin:6px 0">Ghi chú: ${esc(c.note)}</p>` : ''}
      </div>
    </div>`;
    const nhan = c.checks.find(x => x.kind === 'open');
    const lechHang = c.checks.reduce((s, x) => s + x.items.filter(i => i.expected !== i.counted).length, 0);
    return `<div class="card ca1">
      <div class="row ca1dau">
        <div class="grow"><h3 style="margin:0">Ca ${esc(c.shift_name || '?')}${c.mid ? ' <span class="badge warn">bàn giao giữa ca</span>' : ''}</h3>
          <div class="dim">${nhan ? `${esc(nhan.who || '')} nhận ${gioPhut(nhan.at)}${nhan.cash_counted !== nhan.cash_expected ? ' (lệch ' + tienK(nhan.cash_counted - nhan.cash_expected) + ')' : ''} · `
            : 'không nhận ca · '}${esc(c.who || '')} chốt ${gioPhut(c.closed_at)}</div></div>
        <div class="dauhieu">${lechTien(c.diff, true)}${lechHang ? `<span class="badge warn">${lechHang} món lệch</span>` : ''}</div>
      </div>
      ${phan(c)}
      <div class="ctphan c-ket">
        <div class="ctmuc"><b>💵 Két</b><span></span></div>
        <div class="kdong"><span>Tiền mặt phải có · đếm được</span><b>${dong(c.expected_cash)} · ${dong(c.counted_cash)}</b></div>
        ${c.counted_cash !== c.handover_cash ? `<div class="kdong"><span>Nộp chủ · để lại két</span><b>${dong(c.counted_cash - c.handover_cash)} · ${dong(c.handover_cash)}</b></div>`
          : `<div class="kdong"><span>Để lại hết trong két</span><b>${dong(c.handover_cash)}</b></div>`}
        ${c.sales_transfer + c.member_transfer + (c.debt_transfer || 0) ? `<div class="kdong ck"><span>Chuyển khoản</span><b>${dong(c.sales_transfer + c.member_transfer + (c.debt_transfer || 0))}</b></div>` : ''}
        ${c.note ? `<p class="dim" style="margin:6px 0">Ghi chú: ${esc(c.note)}</p>` : ''}
      </div>
      <button class="btn ghost nho" data-act="closeOpen" data-id="${c.id}">Biên bản đầy đủ ›</button>
    </div>`;
  };

  const mo = d.open;
  return `<div class="wrap">
    <button class="lui" data-act="tab" data-id="more">‹ Thêm</button>
    <h2>Lịch sử chốt ca</h2>
    <div class="ngaynav">
      <button class="btn ghost nho" data-act="cdNgay" data-d="${d.prev || ''}" ${d.prev ? '' : 'disabled'} title="Ngày có chốt ca trước đó">‹</button>
      <input type="date" id="cdNgay" value="${esc(d.date)}" max="${esc(d.today)}">
      <button class="btn ghost nho" data-act="cdNgay" data-d="${d.next || ''}" ${d.next ? '' : 'disabled'} title="Ngày có chốt ca sau đó">›</button>
      ${d.date !== d.today ? `<button class="btn ghost nho" data-act="cdNgay" data-d="${d.today}">Hôm nay</button>` : ''}
    </div>
    <p class="dim" style="margin:4px 0 12px">${thuCua(d.date)}, ${ngayDep(d.date)}</p>
    ${tat.length ? `<div class="stats">
      <div class="stat"><div class="n">${tienK(tGoi)}</div><div class="l">Gói tập · ${nGoi} lượt</div></div>
      <div class="stat"><div class="n">${tienK(tBan)}</div><div class="l">Bán hàng</div></div>
      <div class="stat"><div class="n">${tienK(tChi)}</div><div class="l">Chi từ két</div></div>
      <div class="stat"><div class="n">${tienK(nop)}</div><div class="l">Rút mang về</div></div>
    </div>` : ''}
    ${tat.length ? (() => {
      /* Tổng chuyển khoản cả ngày: một dòng to để đối chiếu app ngân hàng,
         bấm mở ra từng khoản (giờ, khách, ai thu). */
      const ck = d.ck || [], tong = ck.reduce((s, x) => s + x.amount, 0);
      const theo = t => ck.filter(x => x.type === t).reduce((s, x) => s + x.amount, 0);
      const tach = [['goi', 'gói tập'], ['sale', 'bán hàng'], ['no', 'trả nợ']].filter(([t]) => theo(t)).map(([t, ten]) => ten + ' ' + dong(theo(t)));
      return `<details class="card cktong">
        <summary><span class="grow"><b>🏦 Tổng chuyển khoản cả ngày</b>
          <span class="dim">${ck.length ? ck.length + ' khoản' + (tach.length ? ' · ' + tach.join(' · ') : '') : 'không có khoản nào'}${mo ? ' · tính cả ca đang mở' : ''}</span></span>
          <b class="ckso">${dong(tong)}</b></summary>
        ${ck.length ? `<div class="ckds">${ck.map(x => `<button class="ctdong" ${x.member_id ? `data-act="memOpen" data-id="${x.member_id}"` : 'disabled'}>
            <span class="grow">${x.member ? '<b>' + esc(x.member) + '</b> · ' : ''}${esc(x.type === 'sale' ? (x.what || 'bán hàng') : x.what)}
              <i>${gioPhut(x.at)} · ${esc(x.who)}</i></span><span class="tienkh">${dong(x.amount)}</span></button>`).join('')}</div>
          <p class="dim" style="margin:8px 0 0">Bấm để xem từng khoản — so với lịch sử app ngân hàng hôm đó.</p>` : ''}
      </details>`;
    })() : ''}
    ${d.staff.length ? `<div class="card ailam"><b>👤 Ai đi làm</b>${d.staff.map(x => `<span>${esc(x.name)}
        <i>${gioPhut(x.in)}–${x.out ? gioPhut(x.out) : 'đang làm'}</i></span>`).join('')}</div>` : ''}
    ${d.closes.map(the).join('')}
    ${mo ? `<div class="card ca1 dangmo">
        <div class="row ca1dau"><div class="grow"><h3 style="margin:0">${mo.received ? 'Ca ' + esc(mo.received.shift_name) : 'Két đang mở'} — chưa chốt</h3>
          <div class="dim">${mo.received ? esc(mo.received.who || '') + ' nhận ' + gioPhut(mo.received.at) : 'chưa ai nhận ca'}</div></div>
          <span class="badge warn">đang mở</span></div>
        ${phan(mo)}
        <div class="ctphan c-ket"><div class="ctmuc"><b>💵 Két</b><span></span></div>
          <div class="kdong"><span>Tiền mặt phải có lúc này</span><b>${dong(mo.expected_cash)}</b></div></div>
      </div>` : ''}
    ${!tat.length ? '<div class="card trong"><p class="muted" style="margin:0">Ngày này không có ca nào chốt.</p></div>' : ''}
    ${d.free.length ? `<h3 class="muc">Dịch vụ miễn phí trong ngày</h3>
      <div class="list">${d.free.map(x => `<button class="item" data-act="memOpen" data-id="${x.member_id}" style="width:100%;text-align:left">
        <span class="grow"><b>${esc(x.member)}</b> · ${esc(x.package_name)} ${x.days} ngày
          <div class="dim">${gioPhut(x.at)} · ${esc(x.who || '')}</div></span></button>`).join('')}</div>` : ''}
  </div>`;
},

/* ---------------- hàng hoá (chủ) ---------------- */
goods(rows, groups){
  /* Mỗi mục một khung. Món nằm trong khung theo đúng thứ tự hiện ở quầy;
     nắm ⋮⋮ để kéo lên xuống hoặc sang khung khác. Danh sách món viết liền
     không khoảng trắng để khung trống còn khớp :empty (hiện chữ "kéo vào"). */
  const mon = p => `<div class="item spkeo${p.stock <= 0 ? ' hethang' : ''}" data-id="${p.id}"><span class="keo" title="Kéo để đổi chỗ">⋮⋮</span><button class="grow nutmo" data-act="prodOpen" data-id="${p.id}">
      <div class="grow"><b>${esc(p.name)}</b> ${p.active ? '' : '<span class="badge">đã ẩn</span>'}
        ${p.sell ? '' : '<span class="badge">đồ dùng</span>'} ${p.count_shift ? '' : '<span class="badge">không đếm</span>'}
        <div class="dim">${p.sell ? 'bán ' + (p.price ? dong(p.price) : '<span style="color:var(--warn)">chưa có giá</span>') : 'không bán'}
          ${p.cost ? ' · nhập ' + dong(p.cost) : ''}</div></div>
      <span class="badge ${p.stock < 0 ? 'bad' : p.stock <= 3 ? 'warn' : ''}">tồn ${p.stock}</span>
    </button><button class="xoa" data-act="prodDel" data-id="${p.id}" title="Xoá món">×</button></div>`;
  return `<div class="wrap">
    <div class="row" style="margin-bottom:12px">
      <h2 class="grow">Hàng hoá & đồ dùng</h2>
      <button class="btn ghost nho" data-act="grpNew" data-k="sp">+ Mục</button>
      <button class="btn pri nho" data-act="prodOpen" data-id="0">+ Món</button>
    </div>
    <details class="hd"><summary>Hướng dẫn</summary><p>Nắm <b>⋮⋮</b> để kéo đổi thứ tự — kéo món lên xuống, sang mục khác, hoặc kéo cả mục.
      Quầy và bước đếm hàng khi giao ca xếp đúng theo thứ tự này. Bấm vào tên mục để đổi tên.
      Món hết hàng hiện mờ. <b>×</b> để xoá hẳn món hoặc cả mục — hoá đơn cũ vẫn giữ tên món.</p></details>
    <div class="dsnhom" id="hangDs">${groups.map(g => {
      const ds = rows.filter(p => p.category === g.name);
      return `<div class="card grp nhomkeo" data-gid="${g.id}">
        <div class="row grphead">
          <span class="keo keonhom" title="Kéo để đổi thứ tự mục">⋮⋮</span>
          <input class="o oten grow gten" data-gid="${g.id}" value="${esc(g.name)}" aria-label="Tên mục">
          <span class="dim">${ds.length} món</span>
          <button class="btn ghost nho" data-act="prodOpen" data-id="0" data-cat="${esc(g.name)}">+ Món</button>
          <button class="xoa" data-act="grpDel" data-id="${g.id}" data-n="${ds.length}" title="Xoá mục">×</button>
        </div>
        <div class="list dssp" data-trong="Kéo món vào đây">${ds.map(mon).join('')}</div>
      </div>`; }).join('')}</div>
    ${rows.length ? '' : '<div class="card trong"><p class="muted" style="margin:0">Chưa có món nào. Thêm nước, thực phẩm bổ sung, găng tay… để bán và đếm khi giao ca.</p></div>'}
  </div>`;
},

prodEdit(p, cats){
  const moi = !p.id;
  const cur = p.category || cats[0] || 'Nước';
  const goiY = [...new Set(cats.concat([cur]))];
  const hop = (ten, chon, tieu, mota) => `<label class="pick${chon ? ' on' : ''}" style="margin-bottom:8px">
      <input type="checkbox" name="${ten}" ${chon ? 'checked' : ''}>
      <div><b>${tieu}</b><div class="dim">${mota}</div></div></label>`;
  return `<div class="wrap">
    <button class="lui" data-act="tab" data-id="goods">‹ Hàng hoá</button>
    <h2 style="margin-bottom:14px">${moi ? 'Món mới' : esc(p.name)}</h2>
    <form id="prodForm" class="hep">
      <div class="field"><label>Tên món</label><input name="name" value="${esc(p.name || '')}" required autocomplete="off"></div>
      <div class="field"><label>Mục <span class="dim">(thêm mục mới ở màn Hàng hoá)</span></label>
        <select name="category">${goiY.map(c => `<option value="${esc(c)}" ${c === cur ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></div>
      <div class="hai">
        <div class="field"><label>Giá bán</label><input name="price" inputmode="numeric" value="${oTien(p.price)}" placeholder="15 = 15.000đ"></div>
        <div class="field"><label>Giá nhập <span class="dim">(để tính lãi)</span></label>
          <input name="cost" inputmode="numeric" value="${oTien(p.cost)}" placeholder="không bắt buộc"></div>
      </div>
      ${moi ? `<div class="field"><label>Số lượng đang có</label><input name="stock" inputmode="numeric" placeholder="0"></div>` : ''}
      ${hop('sell', moi || p.sell, 'Bán ở quầy', 'Bỏ chọn nếu là đồ dùng của quán: khăn, chìa khoá tủ, bóng…')}
      ${hop('count_shift', moi || p.count_shift, 'Đếm khi giao ca', 'Hiện trong bước đếm hàng lúc nhận ca và chốt ca.')}
      ${moi ? '' : hop('active', p.active, 'Đang dùng', 'Bỏ chọn để ẩn hẳn, số liệu cũ vẫn giữ.')}
      <button class="btn pri" type="submit" style="margin-top:6px">Lưu</button>
    </form>
    ${moi ? '' : `<div class="card" style="margin-top:14px">
      <h3>Kho · đang có <b>${p.stock}</b></h3>
      <div class="row" style="margin-bottom:10px">
        <input id="khoNhap" class="o grow" inputmode="numeric" placeholder="số lượng hàng mới về">
        <button class="btn nho" data-act="khoNhap">+ Nhập hàng</button>
      </div>
      <div class="row">
        <input id="khoKiem" class="o grow" inputmode="numeric" placeholder="đếm trên kệ được bao nhiêu">
        <button class="btn ghost nho" data-act="khoKiem">Đặt theo số đếm</button>
      </div>
      <p class="dim" style="margin:10px 0 0">Bán ở quầy tự trừ kho; nhận ca / chốt ca đặt lại theo số đếm. Tồn âm nghĩa là nên kiểm kho lại.</p>
    </div>`}
  </div>`;
},

/* ---------------- gói tập & dịch vụ (chủ) ---------------- */
packs(rows, groups){
  const dong1 = g => `<div class="item goirow ${g.kind === 'goi' ? 'goikeo' : 'dvkeo'}${g.active ? '' : ' tat'}" data-id="${g.id}">
      <span class="keo" title="Kéo để đổi chỗ">⋮⋮</span>
      <input class="o oten grow pk" data-k="name" value="${esc(g.name)}">
      <label class="nho2 ngaylb"><input class="o num pk ngay" data-k="days" inputmode="tel"
             value="${esc(g.days_text || String(g.days))}"> ngày</label>
      <span class="bang dim" data-loai="${g.kind !== 'goi' ? LOAI_DV[g.kind] : ''}">${g.days_text ? '= ' + g.days : (g.kind !== 'goi' ? LOAI_DV[g.kind] : '')}</span>
      <label class="nho2 gialb"><input class="o num pk${g.price || g.kind !== 'goi' ? '' : ' thieu'}" data-k="price" inputmode="numeric"
             value="${oTien(g.price)}" placeholder="${g.kind === 'goi' ? 'giá' : 'miễn phí'}"> đ</label>
      <span class="nho2 dunglb"><label title="Đang dùng"><input type="checkbox" class="pk" data-k="active" ${g.active ? 'checked' : ''}> dùng</label>
        ${g.kind === 'goi' ? `<label title="Giá khuyến mãi: chỉ bán cho khách đăng ký lần đầu, mỗi người một lần"><input type="checkbox" class="pk" data-k="new_only" ${g.new_only ? 'checked' : ''}> khách mới</label>
        <label title="Gói tập thử (vé 1 buổi…): khách mua gói này rồi vẫn được mua giá khách mới"><input type="checkbox" class="pk" data-k="trial" ${g.trial ? 'checked' : ''}> tập thử</label>` : ''}</span>
      <button class="xoa" data-act="packDel" data-id="${g.id}" title="Xoá gói">×</button>
    </div>`;
  const goi = rows.filter(g => g.kind === 'goi');
  const dv  = rows.filter(g => g.kind !== 'goi');
  return `<div class="wrap">
    <h2 style="margin-bottom:6px">Gói tập & dịch vụ</h2>
    <details class="hd"><summary>Hướng dẫn</summary><p>Sửa xong ô nào là tự lưu. Đổi giá không ảnh hưởng người đã đóng trước đó.
      Bỏ dấu “dùng” để ẩn khỏi màn bán, <b>×</b> để xoá hẳn — khách đã đăng ký gói đó vẫn giữ nguyên lịch sử.
      Đánh dấu “khách mới” cho gói giá khuyến mãi: máy quầy chỉ bán được cho người đăng ký lần đầu (có số điện thoại thật, không trùng hồ sơ cũ), mỗi người một lần.</p>
      <p>Mỗi mục gói là một nhóm khách: thường, học sinh sinh viên… Hết hạn = ngày đăng ký + số ngày,
      gõ được kiểu cộng: <b>31+30+31+7</b> cho gói 3 tháng tặng 1 tuần. Nắm <b>⋮⋮</b> để kéo đổi thứ tự hoặc sang mục khác.</p>
      <p><b>Bảo lưu</b>: khách nghỉ N ngày, hạn lùi ra N ngày, tra tên thấy “đang bảo lưu”.
      <b>Cộng ngày</b> (cộng dồn, tặng buổi…): cộng thẳng N ngày vào hạn. Số ngày ở đây là mặc định, lúc làm cho khách vẫn sửa được.</p></details>

    <div class="row" style="margin:14px 0 8px"><h3 class="muc grow" style="margin:0">Gói tập</h3>
      <button class="btn pri nho" data-act="grpNew" data-k="goi">+ Mục</button></div>
    <div class="dsnhom" id="goiDs">${groups.map(gr => {
      const ds = goi.filter(g => g.grp === gr.name);
      return `<div class="card grp nhomkeo" data-gid="${gr.id}">
        <div class="row grphead">
          <span class="keo keonhom" title="Kéo để đổi thứ tự mục">⋮⋮</span>
          <input class="o oten grow gten" data-gid="${gr.id}" value="${esc(gr.name)}" aria-label="Tên mục">
          <button class="btn ghost nho" data-act="packNew" data-k="goi" data-grp="${esc(gr.name)}">+ Gói</button>
          <button class="xoa" data-act="grpDel" data-id="${gr.id}" data-n="${ds.length}" title="Xoá mục">×</button>
        </div>
        <div class="list dsgoi" data-trong="Kéo gói vào đây">${ds.map(dong1).join('')}</div>
      </div>`; }).join('')}</div>

    <div class="row" style="margin:20px 0 8px;flex-wrap:wrap"><h3 class="muc grow" style="margin:0">Dịch vụ cộng thêm</h3>
      <button class="btn nho" data-act="packNew" data-k="baoluu">+ Bảo lưu</button>
      <button class="btn nho" data-act="packNew" data-k="congngay">+ Cộng ngày</button></div>
    <div class="list dsdv" id="dvDs">${dv.map(dong1).join('') || '<div class="item"><span class="muted">Chưa có dịch vụ.</span></div>'}</div>
  </div>`;
},

/* ---------------- bộ phận (chủ) ---------------- */
depts(rows){
  return `<div class="wrap">
    <div class="row" style="margin-bottom:6px">
      <h2 class="grow">Bộ phận</h2>
      <button class="btn pri nho" data-act="deptNew">+ Thêm</button>
    </div>
    <p class="dim" style="margin:0 0 12px">Dùng cho chấm công, xếp ca và bảng lương. Chỉ có một bộ phận thì app không hỏi "làm bên nào" nữa.
      Bộ phận đã có giờ công thì không xoá được (để bảng cũ còn đúng) — đổi tên thì được.</p>
    <div class="list">${rows.map(b => `<div class="item" data-id="${b.id}">
        <input type="color" class="dp mau" data-k="color" value="${esc(b.color || '#22c55e')}">
        <input class="o oten grow dp" data-k="name" value="${esc(b.name)}">
        <button class="xoa" data-act="deptDel" data-id="${b.id}" title="Xoá">×</button>
      </div>`).join('')}</div>
  </div>`;
},

});

/* ============================================================
   LUỒNG
   ============================================================ */
Object.assign(App, {
  memQ: '',
  memLoc: 'sap',
  memLuuY: '',
  cart: {},
  posMethod: 'cash',
  _timLuot: 0,

  async renderGym(view){
    switch (this.tab){
      case 'members': {
        const d = this.data.memList = await API.call('member_search',
          {q: this.memQ, filter: this.memLuuY || this.memLoc});
        view.innerHTML = Views.members(d, this.memQ, this.memLoc, this.memLuuY);
        this.wireMembers();
        break;
      }
      case 'member': {
        this.data.mem = await API.call('member_get', {id: this.memId});
        if (this.msSua) await this.layGoi();
        view.innerHTML = Views.member(this.data.mem, this.msSua, this.data.packs);
        this.wireMember();
        break;
      }
      case 'memberEdit':
        view.innerHTML = Views.memberEdit(this.memEditing || {}, this.memDup);
        break;
      case 'renew':
      case 'addon': {
        await this.layGoi();
        if (!this.data.mem || this.data.mem.member.id !== this.memId)
          this.data.mem = await API.call('member_get', {id: this.memId});
        if (this.tab === 'renew') this.veRenew(); else this.veAddon();
        break;
      }
      case 'debts': {
        if (!API.isManager()){ this.tab = 'members'; return this.renderGym(view); }
        const r = await API.call('debt_list');
        view.innerHTML = Views.debts(r.rows);
        break;
      }
      case 'vanTay':
        view.innerHTML = Views.vanTay();
        break;
      case 'saoLuu': {
        if (!API.user || API.user.role !== 'owner'){ this.tab = 'more'; return this._render(); }
        view.innerHTML = Views.saoLuu(await API.call('backup_list'));
        break;
      }
      case 'loiLog': {
        if (!API.isManager()){ this.tab = 'members'; return this.renderGym(view); }
        view.innerHTML = Views.loiLog(await API.call('loi_log'));
        break;
      }
      case 'cards': {
        if (!API.isManager()){ this.tab = 'members'; return this.renderGym(view); }
        view.innerHTML = Views.cards(await API.call('card_list'));
        break;
      }
      case 'fpOld': {
        if (!API.isManager()){ this.tab = 'members'; return this.renderGym(view); }
        view.innerHTML = Views.fpOld(await API.call('fp_old_list'));
        break;
      }
      case 'memImport':
        view.innerHTML = Views.memImport(this.data.imp, this.pg);
        if (this._impText) document.getElementById('impText').value = this._impText;
        this.noiPigym();
        break;
      case 'pos': {
        const [d, p] = await Promise.all([API.call('drawer'), API.call('products')]);
        this.data.pos = d;
        this.data.products = p.rows;
        /* Món đã bị ẩn trong lúc nằm trong giỏ thì bỏ ra, không thì bấm Thu
           tiền là máy chủ từ chối cả đơn. */
        for (const id of Object.keys(this.cart))
          if (!p.rows.some(x => x.id === Number(id) && x.sell)) delete this.cart[id];
        if (this.posCat && !p.rows.some(x => x.sell && x.category === this.posCat)) this.posCat = '';
        if (this.demTo === undefined) this.docDemTien();
        view.innerHTML = Views.pos(d, p.rows, this.posCat);
        this.noiDemNhanh();
        this.veGio();
        break;
      }
      case 'giaoca': {
        const gc = this.gc;
        if (!gc){ this.tab = 'pos'; return this.renderGym(view); }
        const d = this.data.pos = await API.call('drawer');
        /* Người đứng tên: giữ người đã chọn nếu còn trong danh sách; không
           thì chọn sẵn chính mình (nếu mình đang trong ca), người đang giữ
           ca (lúc chốt), hoặc người duy nhất đang trong ca. */
        {
          const ds = dsNguoi(d, gc);
          if (!ds.some(x => x.id === gc.nguoi)){
            const toi = ds.find(x => x.id === API.user.id && x.ghi !== 'tôi');
            gc.nguoi = gc.mode !== 'open' && d.drawer.received ? d.drawer.received.employee_id
                     : toi ? toi.id : ds.length === 1 ? ds[0].id : 0;
          }
        }
        if (gc.mode === 'open'){
          /* Chỉ nhận được ca đang trong giờ. Ngoài giờ thì báo luôn, đừng để
             người ta đếm hết két rồi mới bị từ chối. */
          const duoc = d.shifts.filter(s => s.can_open);
          if (d.shifts.length && !duoc.length){
            toast('Bây giờ chưa tới giờ nhận ca nào — ' + d.shifts.map(c => 'ca ' + c.name + ' ' + gioCa(c)).join(', '), 'warn');
            this.gc = null;
            this.tab = 'pos';
            return this.renderGym(view);
          }
          if (!duoc.some(s => s.id === gc.ca)) gc.ca = duoc.length ? duoc[0].id : 0;
        } else if (d.drawer.received && d.drawer.received.shift_id){
          gc.ca = d.drawer.received.shift_id;
        } else if (!d.shifts.some(s => s.id === gc.ca)) gc.ca = caGanNhat(d.shifts, 'end_time');
        /* Máy khác vừa nhận ca xong thì thôi, đừng để người ta đếm hết một
           lượt rồi mới bị máy chủ từ chối. */
        if (gc.mode === 'open' && d.drawer.received){
          toast(`${d.drawer.received.who} đã nhận ca ${d.drawer.received.shift_name} rồi`, 'warn');
          this.gc = null;
          this.tab = 'pos';
          return this.renderGym(view);
        }
        this.veGiaoCa();
        break;
      }
      case 'rutKet': {
        if (!API.isManager()){ this.tab = 'pos'; return this.renderGym(view); }
        this.data.pos = await API.call('drawer');
        const k = this.data.pos.drawer;
        if (!this.gc || this.gc.mode !== 'rut'){
          const sd = this.gcTuDem();
          this.gc = {mode: 'rut', dem: sd.dem, de: k.float_cash ? oTien(k.float_cash) : '', note: '', to: sd.to, hang: {}};
        }
        this.veRutKet();
        break;
      }
      case 'gcDone':
        if (!this.gcRes){ this.tab = 'pos'; return this.renderGym(view); }
        view.innerHTML = Views.gcDone(this.gcRes);
        break;
      case 'revenue':
        view.innerHTML = Views.revenue(await API.call('revenue', this.data.month ? {month: this.data.month} : {}));
        this.wireMonth();
        break;
      case 'closeView':
        view.innerHTML = Views.closeView(await API.call('close_get', {id: this.closeId}));
        break;
      case 'closeDay': {
        const d = await API.call('close_day', this.cdDate ? {date: this.cdDate} : {});
        this.cdDate = d.date;
        view.innerHTML = Views.closeDay(d);
        const n = document.getElementById('cdNgay');
        if (n) n.addEventListener('change', () => { if (n.value){ this.cdDate = n.value; this.render(); } });
        break;
      }
      case 'goods': {
        const r = await API.call('products', {all: true});
        this.data.goods = r.rows;
        this.data.goodsGroups = r.groups || [];
        view.innerHTML = Views.goods(r.rows, this.data.goodsGroups);
        this.wireNhom('sp');
        break;
      }
      case 'prodEdit': {
        if (!this.data.goods || !this.data.goodsGroups){
          const r = await API.call('products', {all: true});
          this.data.goods = r.rows;
          this.data.goodsGroups = r.groups || [];
        }
        const p = this.data.goods.find(x => x.id === this.prodId) || {active: 1, category: this.prodCat || ''};
        view.innerHTML = Views.prodEdit(p, this.data.goodsGroups.map(g => g.name));
        break;
      }
      case 'packs': {
        const r = await API.call('packages', {all: true});
        view.innerHTML = Views.packs(r.rows, r.groups || []);
        this.wireLuuO('.pk', 'package_save');
        this.wireNhom('goi');
        break;
      }
      case 'depts':
        view.innerHTML = Views.depts((await API.call('departments')).rows);
        this.wireLuuO('.dp', 'dept_save');
        break;
      default:
        this.tab = this.tabDau();
        return this._render();
    }
  },

  /* ---------------- hội viên ---------------- */

  wireMembers(){
    const q = document.getElementById('memQ');
    if (!q) return;
    let hen;
    q.addEventListener('input', () => {
      clearTimeout(hen);
      hen = setTimeout(() => this.timHoiVien(q.value), 200);
    });
    /* Khách đứng trước quầy hỏi "em còn hạn không" — mở tab là gõ được
       ngay. Đặt con trỏ ở cuối để gõ tiếp chữ đã có. */
    q.focus();
    q.setSelectionRange(q.value.length, q.value.length);
  },

  /* Mỗi lần gõ là một lượt hỏi. Gõ nhanh "lan anh" thì lượt "la" có thể về
     SAU lượt "lan anh" và đè kết quả cũ lên — nên chỉ nhận lượt mới nhất. */
  async timHoiVien(q){
    this.memQ = q;
    const luot = ++this._timLuot;
    try{
      const d = await API.call('member_search', {q, filter: this.memLuuY || this.memLoc});
      if (luot !== this._timLuot || this.tab !== 'members') return;
      this.data.memList = d;
      document.getElementById('memList').innerHTML = Views.memRows(d, q, this.memLuuY);
      const c = document.getElementById('memLoc');
      if (c) c.classList.toggle('an', !!q.trim());
    }catch(e){ toast(e.message, 'bad'); }
  },

  wireMember(){
    /* Khung sửa gói: đổi gói hoặc ngày bắt đầu thì hết hạn = bắt đầu + số ngày gói. */
    const msf = document.querySelector('.msform');
    if (msf){
      const g = document.getElementById('msGoi'), bd = document.getElementById('msStart'), kt = document.getElementById('msEnd');
      const gia = document.getElementById('msGia');
      const tinh = () => {
        const n = Number(g ? g.selectedOptions[0].dataset.days : msf.dataset.days);
        if (g && bd.value && n > 0) kt.value = congNgay(bd.value, n);
      };
      /* Có chênh tiền thì hiện chỗ chọn chênh lệch đi đâu. */
      const chenh = () => {
        if (!gia) return;
        const lech = doiTien(gia.value) - Number(gia.dataset.cu);
        const o = document.getElementById('msChenhO'), so = document.getElementById('msChenhSo'), cg = document.getElementById('msChenhGoi');
        if (o) o.hidden = !lech;
        if (so) so.textContent = lech > 0 ? 'khách đóng thêm ' + dong(lech) : 'trả lại khách ' + dong(-lech);
        if (cg) cg.hidden = !lech;
      };
      if (g) g.addEventListener('change', () => {
        tinh();
        const gm = Number(g.selectedOptions[0].dataset.gia);
        if (gia && g.value !== '0' && gm > 0){ gia.value = oTien(gm); chenh(); }
      });
      bd.addEventListener('change', tinh);
      if (gia){
        gia.addEventListener('input', chenh);
        gia.addEventListener('change', () => { if (gia.value.trim()) gia.value = gia.value.trim() === '0' ? '0' : oTien(doiTien(gia.value)); chenh(); });
      }
    }
    const af = document.getElementById('anhFile');
    if (af) af.addEventListener('change', () => {
      const file = af.files && af.files[0];
      if (!file) return;
      const img = new Image();
      img.onload = () => { const a = anhVuong(img, img.naturalWidth, img.naturalHeight); URL.revokeObjectURL(img.src); this.luuAnh(a); };
      img.onerror = () => toast('Không đọc được ảnh này', 'bad');
      img.src = URL.createObjectURL(file);
    });
    const hm = document.getElementById('noHm');
    if (hm) hm.addEventListener('change', async () => {
      const v = hm.value.trim() === '' ? 0 : doiTien(hm.value);
      try{
        await API.call('member_save', {id: this.memId, debt_limit: v});
        this.data.mem.member.debt_limit = v;
        hm.value = v ? oTien(v) : '';
        toast(v ? 'Hạn mức nợ ' + dong(v) : 'Bỏ hạn mức nợ', 'ok');
      }catch(e){ toast(e.message, 'bad'); }
    });
    const n = document.getElementById('memNote');
    if (n) n.addEventListener('change', async () => {
      try{
        await API.call('member_save', {id: this.memId, note: n.value});
        this.data.mem.member.note = n.value;
        toast('Đã lưu ghi chú', 'ok');
      }catch(e){ toast(e.message, 'bad'); }
    });
  },

  veRenew(){
    this.tatCam();
    const view = document.getElementById('view');
    view.innerHTML = Views.renew(this.data.mem.member, this.data.packs, this.rn, this.data.packGroups,
      this.data.mem.luot_that != null ? this.data.mem.luot_that > 0 : (this.data.mem.history || []).length > 0);
    const f = document.getElementById('camFile');
    if (f) f.addEventListener('change', () => {
      const file = f.files && f.files[0];
      if (!file) return;
      const img = new Image();
      img.onload = () => { this.docRenew(); this.rn.card = thuNhoAnh(img, img.naturalWidth, img.naturalHeight); URL.revokeObjectURL(img.src); this.veRenew(); };
      img.onerror = () => toast('Không đọc được ảnh này', 'bad');
      img.src = URL.createObjectURL(file);
    });
    const cap = () => {
      const g = this.data.packs.find(p => p.id === this.rn.pid);
      if (!g) return;
      const s = document.getElementById('rnStart').value;
      const o = document.getElementById('rnPrice').value.trim();
      const gia = o === '' ? g.price : doiTien(o);          /* bỏ trống = thu đúng giá gói */
      document.getElementById('rnEnd').textContent = document.getElementById('rnEnd2').textContent = s ? ngayDep(congNgay(s, g.days)) : '—';
      const b = document.getElementById('rnBtn');
      if (b.dataset.khoa) return;                           /* thiếu ảnh / chưa có giá: giữ nguyên chữ */
      b.disabled = !!gia && !this.rn.method;
      b.textContent = Views.chuThu(gia, this.rn.method);
    };
    ['rnStart', 'rnPrice'].forEach(id => document.getElementById(id).addEventListener('input', cap));
    /* Rời ô tiền thì viết lại cho rõ: gõ "265" thấy ngay thành "265.000". */
    document.getElementById('rnPrice').addEventListener('change', e => {
      e.target.value = oTien(doiTien(e.target.value)) || (e.target.value.trim() === '0' ? '0' : '');
    });
  },

  /* Đọc các ô trước khi vẽ lại, để bấm đổi gói không làm mất ngày vừa sửa. */
  docRenew(){
    const s = document.getElementById('rnStart');
    if (!s) return;
    this.rn.start = s.value === s.dataset.tu ? '' : s.value;      /* '' = để máy tính, đổi gói thì tính lại */
    this.rn.note  = document.getElementById('rnNote').value;
    const p = document.getElementById('rnPrice').value.trim();
    this.rn.price = p === '' ? null : doiTien(p);
  },

  /* Màn Máy vân tay tự cập nhật khi trạng thái đổi. */
  veVanTay(){
    const v = document.getElementById('view');
    if (v && this.tab === 'vanTay') v.innerHTML = Views.vanTay();
  },

  /* Camera chụp ảnh chân dung trong hồ sơ (camera trước / webcam quầy). */
  async moCamAnh(){
    const box = document.getElementById('anhCam');
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia)
      return toast('Máy này không mở được camera — bấm "Chọn ảnh"', 'warn');
    try{
      if (!await this.moLuong({facingMode: 'user', width: {ideal: 1280}}, 'anhCam')) return;
    }catch(e){ return toast('Không mở được camera (chưa cho phép hoặc không có) — bấm "Chọn ảnh"', 'warn'); }
    box.innerHTML = `<video id="anhVid" class="anhcam" autoplay playsinline muted></video>
      <div class="row" style="gap:8px"><button class="btn ghost nho" data-act="anhThoi">Thôi</button>
        <button class="btn pri grow" data-act="anhChup">📸 Chụp</button></div>`;
    document.getElementById('anhVid').srcObject = this._cam;
  },
  chupAnh(){
    const v = document.getElementById('anhVid');
    if (!v || !v.videoWidth) return toast('Camera chưa lên hình, đợi chút', 'warn');
    const a = anhVuong(v, v.videoWidth, v.videoHeight);
    this.tatCam();
    this.luuAnh(a);
  },
  async luuAnh(a){
    try{
      await API.call('member_photo_save', {id: this.memId, photo: a});
      toast('Đã lưu ảnh', 'ok');
    }catch(e){ toast(e.message, 'bad'); }
    this.render();
  },

  /* Camera chụp thẻ HSSV (webcam máy quầy / camera điện thoại). */
  tatCam(){
    this._luotCam = (this._luotCam || 0) + 1;      /* lượt đang xin quyền dở cũng bỏ */
    if (this._cam){ this._cam.getTracks().forEach(t => t.stop()); this._cam = null; }
  },
  /* Xin luồng hình. Bấm đúp, hoặc rời màn trong lúc máy còn hỏi quyền, thì
     luồng về muộn phải tắt ngay — không thì đèn camera sáng mãi. */
  async moLuong(video, idKhung){
    this.tatCam();
    const luot = this._luotCam;
    const s = await navigator.mediaDevices.getUserMedia({video, audio: false});
    if (luot !== this._luotCam || !document.getElementById(idKhung)){
      s.getTracks().forEach(t => t.stop());
      return null;
    }
    return this._cam = s;
  },
  async moCam(){
    const box = document.getElementById('camBox');
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia)
      return toast('Máy này không mở được camera — bấm "Chọn ảnh có sẵn"', 'warn');
    try{
      if (!await this.moLuong({facingMode: 'environment', width: {ideal: 1920}}, 'camBox')) return;
    }catch(e){ return toast('Không mở được camera (chưa cho phép hoặc không có) — bấm "Chọn ảnh có sẵn"', 'warn'); }
    box.innerHTML = `<video id="camVid" class="anhthe" autoplay playsinline muted></video>
      <div class="row" style="gap:8px"><button class="btn ghost nho" data-act="camThoi">Thôi</button>
        <button class="btn pri grow" data-act="camChup">📸 Chụp</button></div>`;
    document.getElementById('camVid').srcObject = this._cam;
  },
  chupCam(){
    const v = document.getElementById('camVid');
    if (!v || !v.videoWidth) return toast('Camera chưa lên hình, đợi chút', 'warn');
    this.docRenew();
    this.rn.card = thuNhoAnh(v, v.videoWidth, v.videoHeight);
    this.veRenew();
  },

  /* Danh sách khách được ghi nợ, lọc theo chữ gõ (máy chủ lọc). */
  async timKhachNo(q){
    const luot = this._noLuot = (this._noLuot || 0) + 1;
    try{
      const r = await API.call('debt_members', {q: q || ''});
      if (luot !== this._noLuot) return;
      this.noDs = r.rows;
      const box = document.getElementById('noDs');
      if (box) box.innerHTML = Views.noDs(this.noDs);
    }catch(e){ toast(e.message, 'bad'); }
  },

  /* Dịch vụ thêm: vẽ, rồi tính hạn mới ngay khi gõ số ngày. */
  veAddon(){
    const m = this.data.mem.member;
    document.getElementById('view').innerHTML = Views.addon(m, this.data.packs, this.dv);
    const g = this.data.packs.find(p => p.id === this.dv.pid);
    if (!g) return;
    const cap = () => {
      const n = soNgay(document.getElementById('dvDays').value);
      const kq = document.getElementById('dvKq');
      const nay = homNay();
      const goc = m.end_date && m.end_date > nay ? m.end_date : nay;
      if (!n){ kq.innerHTML = ''; return; }
      const moi = congNgay(goc, n);
      if (g.kind === 'baoluu'){
        const tu = document.getElementById('dvFrom').value || nay;
        kq.innerHTML = !m.end_date || m.end_date <= tu
          ? '<span class="badge bad">Gói đã hết hạn trước ngày nghỉ — không bảo lưu được</span>'
          : `Nghỉ tới hết <b>${ngayDep(congNgay(tu, n - 1))}</b>, đi tập lại <b>${ngayDep(congNgay(tu, n))}</b>
             <br>Hạn lùi từ ${ngayDep(m.end_date)} → <b class="moi">${ngayDep(moi)}</b>`;
      } else {
        kq.innerHTML = `Hạn ${m.end_date ? 'từ ' + ngayDep(m.end_date) + ' ' : ''}→ <b class="moi">${ngayDep(moi)}</b> (+${n} ngày)`;
      }
    };
    ['dvDays', 'dvFrom'].forEach(id => { const i = document.getElementById(id); if (i) i.addEventListener('input', cap); });
    cap();
  },

  docAddon(){
    const d = document.getElementById('dvDays');
    if (!d) return;
    this.dv.days  = d.value.trim() === '' ? null : d.value;
    const f = document.getElementById('dvFrom');
    if (f) this.dv.from = f.value;
    this.dv.note  = document.getElementById('dvNote').value;
    const p = document.getElementById('dvPrice').value.trim();
    this.dv.price = p === '' ? 0 : doiTien(p);
  },

  async luuHoiVien(form, chiLuu, force){
    if (this._dangLuuKh) return;            /* bấm đúp là ra hai hồ sơ */
    const f = new FormData(form);
    const m = {name: f.get('name'), phone: f.get('phone'), fp_code: f.get('fp_code'), note: f.get('note')};
    const cu = this.memEditing || {};
    /* Số đã che mà để trống = giữ số cũ, đừng gửi lên kẻo xoá mất. */
    if (cu.phone_hidden && !String(m.phone || '').trim()) delete m.phone;
    this._dangLuuKh = true;
    try{
      const r = await API.callMotLan('member_save', Object.assign({id: cu.id || 0, force: !!force}, m), this.phieuKh);
      this.memDup = null;
      this.memId = r.id;
      this.msSua = 0;
      if (cu.id){ toast('Đã lưu', 'ok'); return this.go('member'); }
      toast('Đã thêm ' + m.name, 'ok');
      this.memQ = '';
      if (chiLuu) return this.go('member');
      /* Chưa nhận ca thì hồ sơ vẫn lưu, mở hồ sơ ra — nhận ca xong gia hạn sau. */
      if (await this.batDauGiaHan(null) === false) this.go('member');
    }catch(e){
      if (e.data && e.data.code === 'dup'){
        this.memEditing = Object.assign({}, cu, m, m.phone ? {phone_hidden: 0} : {});
        this.memDup = e.data.dup;
        return this.render();
      }
      toast(e.message, 'bad');
    }finally{ this._dangLuuKh = false; }
  },

  /* Chấm công vào xong thì mở luôn màn nhận ca (nếu đang trong giờ nhận và
     chưa ai giữ két) — đúng thứ tự quy trình, đỡ một lần bấm. Ra ca xong
     thì về màn chấm công. */
  /* Chấm công xong thì về màn chấm công — màn đó chỉ tiếp bước sau (ra
     máy quầy nhận ca). Nhận ca không tự mở trên điện thoại nữa: nhận ca,
     bán hàng, chốt ca làm trên máy tính ở quầy. */
  sauChamCong(){ this.go('home'); },

  /* Điện thoại đang mở màn chấm công thì hỏi máy chủ 8 giây một lần: máy
     quầy vừa nhận ca / chốt ca cho mình thì màn này tự sang bước tiếp. Chỉ
     vẽ lại khi bước thật sự đổi, và thôi hỏi khi rời màn hoặc tắt màn hình. */
  theoDoiHome(st, f){
    clearInterval(this._henHome);
    if (!f) return;
    const ky = (s, x) => JSON.stringify([s.in_shift, x.mine, x.received && x.received.id,
                                         x.closed && x.closed.at, !!x.can_open, x.test_until]);
    const cu = ky(st, f);
    this._henHome = setInterval(async () => {
      if (this.tab !== 'home'){ clearInterval(this._henHome); return; }
      if (document.hidden || this.busy) return;
      try{
        const [s2, f2] = await Promise.all([API.call('my_status'), API.call('gym_flow')]);
        if (this.tab === 'home' && ky(s2, f2) !== cu) this.render();
      }catch(e){}
    }, 8000);
  },

  /* Bảng gói kèm thứ tự mục. Giữ trong this.data cho tới khi có người sửa
     bảng giá (wireLuuO xoá đi). */
  /* moi = mở phiếu thu tiền: luôn hỏi lại bảng giá. Máy quầy mở trang suốt
     nhiều ngày — chủ đổi giá mà quầy vẫn thu giá cũ thì két thiếu tiền. */
  async layGoi(moi){
    if (this.data.packs && !moi) return;
    const r = await API.call('packages');
    this.data.packs = r.rows;
    this.data.packGroups = r.groups || [];
  },

  /* Thu tiền không xong. Giá vừa đổi → lấy giá mới, vẽ lại phiếu cho người
     bán nhìn số đúng. Lần bấm trước thật ra đã lưu → mở chỗ có danh sách. */
  async loiThu(e, el, ve){
    const ma = e.data && e.data.code;
    if (ma === 'gia_doi'){
      try{ await this.layGoi(true); }catch(_){}
      if (this.rn) this.rn.price = null;
      if (this.dv) this.dv.price = null;
      ve();
    } else if (ma === 'da_luu') this.go(ve === this.veGio ? 'pos' : 'member');
    else if (el) el.disabled = false;
    toast(e.message, ma ? 'warn' : 'bad');
  },

  /* Máy quầy chưa nhận ca thì chưa thu tiền gói được — báo ngay lúc bấm,
     đừng để lễ tân điền xong cả form rồi mới bị máy chủ từ chối. */
  async daNhanCa(){
    if (API.isManager()) return true;
    try{
      const d = await API.call('drawer');
      if (d.drawer.received) return true;
      toast('Chưa ai nhận ca — vào Quầy bấm "Nhận ca" trước rồi mới đăng ký / gia hạn', 'warn');
      return false;
    }catch(e){ toast(e.message, 'bad'); return false; }
  },

  async batDauGiaHan(m){
    if (!await this.daNhanCa()) return false;
    try{ await this.layGoi(true); }catch(e){ toast(e.message, 'bad'); return false; }
    /* Chọn sẵn gói khách đang dùng — người gia hạn gần như luôn lấy lại
       đúng gói cũ. Khách mới thì chưa chọn gì, để lễ tân phải bấm. */
    /* Gói giá khách mới thì không chọn sẵn: đã dùng rồi là không mua lại được. */
    const cu = m && this.data.packs.find(p => p.kind === 'goi' && p.name === m.package_name && !p.new_only);
    this.rn = {pid: cu ? cu.id : 0, start: '', price: null, method: '', note: ''};
    this.go('renew');
  },

  /* ---------------- quầy ---------------- */

  /* Bấm thêm món chỉ vẽ lại giỏ hàng, không hỏi máy chủ, không vẽ lại cả
     trang — lễ tân bấm ba chai nước liền tay thì phải nhanh như bấm máy
     tính, và đang gõ dở ô "chi tiền" thì không được mất chữ. */
  veGio(){
    const box = document.getElementById('cart');
    if (!box) return;
    const sp = this.data.products || [];
    box.innerHTML = Views.gioHang(sp, this.cart, this.posMethod, this.posNo, this.noDs, this.posTo, (this.data.pos || {}).free_who);
    if (this.posMethod === 'free') this.noiMien();
    const tim = document.getElementById('noTim');
    if (tim) tim.addEventListener('input', () => {
      clearTimeout(this._noHen);
      this._noHen = setTimeout(() => this.timKhachNo(tim.value.trim()), 250);
    });
    document.querySelectorAll('[data-sl]').forEach(u => {
      const n = this.cart[u.dataset.sl];
      u.hidden = !n;
      u.textContent = n || '';
    });
    /* Thanh nổi trên điện thoại: giỏ có hàng mà đang cuộn ở dưới danh sách
       món thì vẫn thấy tổng tiền, và một chạm là tới chỗ thu. */
    const noi = document.getElementById('gioNoi');
    if (noi){
      const ds = Object.keys(this.cart);
      const sl = ds.reduce((s, id) => s + this.cart[id], 0);
      const tong = ds.reduce((s, id) => { const p = sp.find(x => x.id === Number(id)); return s + (p ? p.price * this.cart[id] : 0); }, 0);
      noi.innerHTML = sl ? `<button class="gionoi" data-act="gioToi"><span>${sl} món</span><b>${dong(tong)}</b><span>Thu tiền ›</span></button>` : '';
      /* Giỏ thật đã nằm trên màn hình thì cất thanh nổi đi — để nguyên là
         nó đè lên đúng nút "Thu" của giỏ. */
      if (this._ngamGio) this._ngamGio.disconnect();
      if (sl && 'IntersectionObserver' in window){
        this._ngamGio = new IntersectionObserver(es => noi.classList.toggle('an', es[0].isIntersecting), {threshold: 0.35});
        this._ngamGio.observe(box);
      }
    }
  },

  /* Đơn đang trên đường gửi thì giỏ đứng yên: bấm thêm món lúc này là món đó
     không vào đơn, mà gửi xong giỏ xoá sạch — khách cầm hàng, sổ không ghi. */
  gioKhoa(){
    if (this._dangBan) toast('Đang lưu đơn vừa bấm — chờ một giây', 'warn');
    return !!this._dangBan;
  },

  /* Chỉ vẽ lại khi người dùng vẫn còn ở màn đó. Đã sang màn khác gõ dở thì
     vẽ lại là mất chữ của họ. */
  veLai(tab){ return this.tab === tab ? this.render() : Promise.resolve(); },

  async ban(el){
    if (this._dangBan) return;
    const items = Object.keys(this.cart).map(id => ({id: Number(id), qty: this.cart[id]}));
    if (!items.length) return;
    const pt = el.dataset.m || this.posMethod;          /* nút "Tiền mặt" / "Chuyển khoản" mang sẵn cách trả */
    const no = pt === 'debt';
    if (no && !this.posNo) return toast('Chọn khách ghi nợ', 'warn');
    const mien = pt === 'free';
    if (mien && !this.posTo) return toast('Chọn ai lấy hàng', 'warn');
    el.disabled = true;
    this._dangBan = true;
    const khung = document.getElementById('cart');
    if (khung) khung.classList.add('khoa');
    try{
      const r = await API.callMotLan('sale_add', {items, method: pt, member_id: no ? this.posNo.id : undefined,
                                            free_to: mien ? this.posTo : undefined,
                                            expect: this.data.products.reduce((s, p) => s + (this.cart[p.id] || 0) * p.price, 0)}, this.phieu);
      this.cart = {};
      this.posMethod = 'cash';
      this.posNo = null; this.noDs = null; this.posTo = '';
      this._dangBan = false;
      if (this.tab === 'pos') this.veGio();
      toast(mien ? `Đã ghi ${r.free_to} lấy, không thu tiền (trị giá ${dong(r.value)})` : no ? `Đã ghi nợ ${dong(r.total)} cho ${r.member} — tổng nợ ${dong(r.debt)}` : `Đã thu ${dong(r.total)} ${pt === 'cash' ? 'tiền mặt' : 'chuyển khoản'}`, 'ok');
      this.veLai('pos');
    }catch(e){
      this._dangBan = false;
      /* Đã lưu từ lần bấm trước: bỏ giỏ, tải lại để thấy đơn đó trong danh
         sách. Giá vừa đổi / món vừa ẩn: tải lại quầy, giữ nguyên giỏ. */
      const ma = e.data && e.data.code;
      if (ma === 'da_luu') this.cart = {};
      if (ma === 'da_luu' || ma === 'gia_doi') await this.veLai('pos');
      else el.disabled = false;
      toast(e.message, ma === 'da_luu' || ma === 'gia_doi' ? 'warn' : 'bad');
    }finally{
      this._dangBan = false;
      const k = document.getElementById('cart');
      if (k) k.classList.remove('khoa');
    }
  },

  /* Mã phiếu của từng việc thu tiền đang mở — xem API.callMotLan. */
  phieu: {}, phieuNo: {}, phieuChi: {}, phieuKho: {}, phieuKh: {},

  /* ---------------- giao ca ---------------- */

  veGiaoCa(){
    document.getElementById('view').innerHTML = Views.giaoCa(this.data.pos, this.gc);
    const gc = this.gc;
    this.noiDemTien(this.data.pos.drawer.expected_cash);

    /* Bước 2: đếm hàng. Gõ tới đâu tô màu dòng đó tới đó. */
    document.querySelectorAll('.demo').forEach(i => {
      i.addEventListener('input', () => {
        i.value = i.value.replace(/\D/g, '');
        gc.hang[i.dataset.id] = i.value;
        this.toDongDem(i.closest('.demdong'));
      });
      i.addEventListener('keydown', e => { if (e.key === 'Enter'){ e.preventDefault(); this.demTiep(i); } });
      i.addEventListener('focus', () => i.select());
    });

    /* Bước 3: số lượt piGym — gõ tới đâu so với app tới đó. */
    const pg = document.getElementById('gcPgSo');
    if (pg) pg.addEventListener('input', () => {
      pg.value = pg.value.replace(/\D/g, '');
      gc.pgSo = pg.value;
      document.getElementById('gcPgLech').innerHTML = Views.pgLechTxt(pg.value.trim(), (this.data.pos.pigym || []).length);
    });
  },

  /* Ô đếm tiền (dùng ở nhận / chốt ca và rút két). Đếm theo tờ thì cộng dồn
     vào ô tổng — đếm 500k, 200k riêng rồi nhân nhẩm là chỗ hay sai nhất. */
  noiDemTien(phaiCo, sauKhi){
    const dem = document.getElementById('gcDem');
    if (dem){
      const ve = () => {
        document.getElementById('gcLech').innerHTML =
          dem.value.trim() ? lechTien(doiTien(dem.value) - phaiCo) : '';
        if (sauKhi) sauKhi();
      };
      document.querySelectorAll('.to').forEach(i => i.addEventListener('input', () => {
        let tong = 0;
        document.querySelectorAll('.to').forEach(x => {
          const n = parseInt(x.value, 10) || 0;
          tong += n * Number(x.dataset.v);
          /* Tiền của từng loại tờ, hiện ngay dưới ô — nhìn là biết gõ nhầm chỗ nào. */
          const tt = document.querySelector(`[data-tt="${x.dataset.v}"]`);
          if (tt) tt.textContent = n ? '= ' + dong(n * Number(x.dataset.v)) : '';
        });
        dem.value = tong ? oTien(tong) : '';
        ve();
      }));
      dem.addEventListener('input', ve);
      dem.addEventListener('change', () => { if (dem.value.trim()) dem.value = oTien(doiTien(dem.value)) || '0'; ve(); });
      ve();
    }
  },

  /* ---------------- bảng đếm tiền nhanh ở Quầy ---------------- */

  /* Số đếm dở giữ trong máy (localStorage) — lỡ tải lại trang hay chuyển
     màn không phải đếm lại. Quá 12 tiếng thì bỏ, đó là lượt đếm cũ. */
  docDemTien(){
    this.demTo = {};
    try{
      const x = JSON.parse(localStorage.getItem('shifthub.demtien') || 'null');
      if (x && x.to && Date.now() - x.at < 12 * 3600e3) this.demTo = x.to;
    }catch(e){}
  },
  luuDemTien(){
    try{
      if (tongTo(this.demTo)) localStorage.setItem('shifthub.demtien', JSON.stringify({to: this.demTo, at: Date.now()}));
      else localStorage.removeItem('shifthub.demtien');
    }catch(e){}
  },
  /* Đếm xong một lượt nhận / chốt ca / rút két thì bỏ số đếm nháp. */
  xoaDemTien(){ this.demTo = {}; this.luuDemTien(); },

  noiDemNhanh(){
    const box = document.getElementById('demNhanh');
    if (!box) return;
    box.addEventListener('toggle', () => { this.demMo = box.open; });
    box.querySelectorAll('.dnso').forEach(i => i.addEventListener('input', () => {
      i.value = i.value.replace(/\D/g, '').slice(0, 4);
      if (i.value === '' || i.value === '0') delete this.demTo[i.dataset.v]; else this.demTo[i.dataset.v] = i.value;
      this.veDemNhanh();
    }));
  },
  veDemNhanh(){
    const tong = tongTo(this.demTo);
    const phaiCo = this.data.pos.drawer.expected_cash;
    MENH_GIA.forEach(v => {
      const n = parseInt(this.demTo[v], 10) || 0;
      const tt = document.querySelector(`.dntt[data-tt="${v}"]`);
      if (tt) tt.textContent = n ? dong(n * v) : '';
    });
    const g = id => document.getElementById(id);
    if (g('dnTong')) g('dnTong').textContent = dong(tong);
    if (g('dnLech')) g('dnLech').innerHTML = tong ? lechTien(tong - phaiCo) : '—';
    if (g('dnTom'))  g('dnTom').textContent = tong ? dong(tong) : 'đếm từng loại tờ';
    this.luuDemTien();
  },
  /* Mang số đếm sang màn nhận / chốt ca (hoặc rút két). */
  gcTuDem(mode){
    const to = Object.keys(this.demTo || {}).length ? Object.assign({}, this.demTo) : null;
    const dem = to ? oTien(tongTo(to)) : '';
    return {to, dem};
  },

  /* ---------------- rút két cuối ngày (quản lý) ---------------- */

  veRutKet(){
    const k = this.data.pos.drawer, gc = this.gc;
    document.getElementById('view').innerHTML = Views.rutKet(this.data.pos, gc);
    const de = document.getElementById('gcDe');
    if (!de) return;
    const tinh = () => {
      const n = doiTien(document.getElementById('gcDem').value);
      const giu = doiTien(de.value);
      const ra = document.getElementById('rutRa');
      ra.textContent = de.value.trim() === '' ? '—' : giu > n ? 'két chỉ có ' + dong(n) : dong(n - giu);
      ra.style.color = de.value.trim() !== '' && giu > n ? 'var(--bad)' : '';
      document.querySelectorAll('[data-act="rutChon"]').forEach(b => b.classList.toggle('on',
        b.dataset.v === 'het' ? de.value.trim() !== '' && giu === n : de.value.trim() !== '' && giu === Number(b.dataset.v)));
    };
    this.noiDemTien(k.expected_cash, tinh);
    de.addEventListener('input', tinh);
    de.addEventListener('change', () => { if (de.value.trim()) de.value = oTien(doiTien(de.value)) || '0'; tinh(); });
    tinh();
  },

  async luuRutKet(el){
    this.docGiaoCa();
    const gc = this.gc, k = this.data.pos.drawer;
    if (!(gc.dem || '').trim()) return toast('Đếm két rồi nhập số tiền đếm được', 'warn');
    if (!(gc.de || '').trim()) return toast('Nhập số tiền để lại làm tiền mặc định sáng mai', 'warn');
    const dem = doiTien(gc.dem), giu = doiTien(gc.de);
    if (giu > dem) return toast(`Không để lại được ${dong(giu)} — két chỉ đếm được ${dong(dem)}`, 'warn');
    if (dem !== k.expected_cash && !(gc.note || '').trim()) return toast('Có lệch — ghi lý do vào ô ghi chú rồi mới rút', 'warn');
    if (!this.hoiLai(el, 'Chắc chắn? Bấm lần nữa', 'Rút két')) return;
    el.disabled = true;
    try{
      this.gcRes = await API.call('drawer_rut', {counted_cash: dem, keep_cash: giu, expected_cash: k.expected_cash, note: gc.note});
      this.gc = null;
      this.xoaDemTien();
      toast(`Đã rút ${dong(dem - giu)} · để lại ${dong(giu)}`, 'ok');
      this.go('gcDone');
    }catch(e){
      el.disabled = false;
      toast(e.message, e.data && e.data.code === 'changed' ? 'warn' : 'bad');
      if (e.data && e.data.code === 'changed') this.render();
    }
  },

  /* Nhảy sang ô đếm kế tiếp còn trống (hết thì về ô trống đầu tiên). */
  demTiep(tu){
    const ds = [...document.querySelectorAll('.demo')];
    const i = ds.indexOf(tu);
    const sau = ds.slice(i + 1).concat(ds.slice(0, i)).find(x => x.value === '');
    if (sau){ sau.focus(); sau.scrollIntoView({block: 'nearest'}); }
    else { tu.blur(); const b = document.getElementById('gcTiep'); if (b) b.focus(); }
  },

  toDongDem(row){
    const ds = this.data.pos.count_items || [];
    const p = ds.find(x => x.id === Number(row.dataset.id));
    const v = this.gc.hang[row.dataset.id];
    const co = v !== undefined && v !== '';
    const l = co ? Number(v) - p.stock : 0;
    row.classList.toggle('khop', co && !l);
    row.classList.toggle('lech', co && !!l);
    row.querySelector('.dl').textContent = co ? (l ? (l > 0 ? '+' : '') + l : '✓') : '';
    const con = ds.filter(x => this.gc.hang[x.id] === undefined || this.gc.hang[x.id] === '').length;
    const b = document.getElementById('gcTiep');
    if (b) b.innerHTML = 'Tiếp: xác nhận ›' + (con ? ` <i class="con">còn ${con}</i>` : '');
  },

  /* Đọc các ô của bước đang mở trước khi chuyển bước. */
  docGiaoCa(){
    const gc = this.gc;
    const dem = document.getElementById('gcDem');
    if (dem){
      gc.dem = dem.value;
      const to = {};
      document.querySelectorAll('.to').forEach(x => { if (x.value) to[x.dataset.v] = x.value; });
      gc.to = Object.keys(to).length ? to : null;
    }
    const de = document.getElementById('gcDe');
    if (de) gc.de = de.value;
    const note = document.getElementById('gcNote');
    if (note) gc.note = note.value;
    const pgSo = document.getElementById('gcPgSo');
    if (pgSo) gc.pgSo = pgSo.value;
  },

  sangBuoc(s){
    this.docGiaoCa();
    const gc = this.gc;
    if (s > gc.step){
      if (gc.step === 1 && !gc.nguoi && dsNguoi(this.data.pos, gc).length)
        return toast(gc.mode === 'open' ? 'Chọn người nhận ca ở trên' : 'Chọn người chốt ca ở trên', 'warn');
      if (gc.step === 1 && !(gc.dem || '').trim()) return toast('Đếm két rồi nhập số tiền mặt đếm được', 'warn');
      if (gc.step === 2){
        const con = (this.data.pos.count_items || []).filter(x => gc.hang[x.id] === undefined || gc.hang[x.id] === '');
        if (con.length) return toast(`Còn ${con.length} món chưa đếm: ${con.slice(0, 3).map(x => x.name).join(', ')}${con.length > 3 ? '…' : ''}`, 'warn');
      }
      if (gc.step === 3){
        const so = (gc.pgSo || '').trim();
        if (so === '' || !/^\d+$/.test(so)) return toast('Gõ số lượt đăng ký piGym ghi trong ca (không có thì gõ 0)', 'warn');
      }
    }
    gc.step = s;
    this.veGiaoCa();
    window.scrollTo(0, 0);
  },

  async luuGiaoCa(el){
    this.docGiaoCa();
    const gc = this.gc, k = this.data.pos.drawer;
    const dem = doiTien(gc.dem);
    const hang = this.data.pos.count_items || [];
    const pgDs = this.data.pos.pigym || [];
    const pgOn = !!this.data.pos.pg_check;
    const pgLech = pgOn && gc.mode !== 'open' && (Number(gc.pgSo) !== pgDs.length || pgDs.some(r => !gc.pg[r.id]));
    const coLech = dem !== k.expected_cash || hang.some(p => Number(gc.hang[p.id]) !== p.stock) || pgLech;
    if (coLech && !(gc.note || '').trim()) return toast('Có lệch — ghi lý do vào ô ghi chú rồi mới xác nhận', 'warn');
    if (!this.hoiLai(el, 'Chắc chắn? Bấm lần nữa', gc.mode === 'open' ? 'Xác nhận nhận ca' : gc.mid ? 'Bàn giao ca' : 'Chốt ca')) return;
    el.disabled = true;
    const items = hang.map(p => ({id: p.id, counted: Number(gc.hang[p.id])}));
    try{
      this.gcRes = gc.mode === 'open'
        ? await API.call('shift_open', {shift_id: gc.ca, cash_counted: dem, expected_cash: k.expected_cash, items, note: gc.note,
                                        employee_id: gc.nguoi || undefined})
        : await API.call('drawer_close', {shift_id: gc.ca, counted_cash: dem,
            expected_cash: k.expected_cash, items, note: gc.note, mid: gc.mid ? 1 : 0, employee_id: gc.nguoi || undefined,
            pg_count: pgOn ? Number(gc.pgSo) : undefined, pg_ok: pgDs.filter(r => gc.pg[r.id]).map(r => r.id)});
      this.gcRes.who = (dsNguoi(this.data.pos, gc).find(x => x.id === gc.nguoi) || {}).name || '';
      this.gc = null;
      this.xoaDemTien();
      toast(gc.mode === 'open' ? 'Đã nhận ca' : gc.mid ? 'Đã bàn giao ca' : 'Đã chốt ca', 'ok');
      /* Trạng thái chấm công để màn "xong" gợi ý chấm công vào / ra. */
      try{ this.data.status = await API.call('my_status'); }catch(e){}
      this.go('gcDone');
    }catch(e){
      el.disabled = false;
      toast(e.message, e.data && e.data.code === 'changed' ? 'warn' : 'bad');
      /* Két vừa đổi: tải lại số mới, những gì đã đếm vẫn giữ trong this.gc. */
      if (e.data && e.data.code === 'changed') this.render();
    }
  },

  /* ---------------- ô tự lưu (gói tập, bộ phận) ---------------- */

  /* Mỗi dòng là một bản ghi; sửa ô nào thì gửi CẢ DÒNG đó lên, vì lệnh lưu
     ở máy chủ cần đủ các trường — gửi thiếu là trường kia thành rỗng. */
  wireLuuO(chon, lenh){
    document.querySelectorAll(chon).forEach(i => i.addEventListener('change', async () => {
      const dong1 = i.closest('[data-id]');
      const d = {id: Number(dong1.dataset.id)};
      dong1.querySelectorAll(chon).forEach(x => {
        const k = x.dataset.k;
        d[k] = x.type === 'checkbox' ? (x.checked ? 1 : 0) : k === 'price' ? doiTien(x.value) : x.value;
      });
      try{
        const r = await API.call(lenh, d);
        if (i.dataset.k === 'price'){ i.value = oTien(d.price); i.classList.toggle('thieu', !d.price && !dong1.querySelector('[data-loai]').dataset.loai); }
        if (i.dataset.k === 'active') dong1.classList.toggle('tat', !d.active);
        if (i.dataset.k === 'days' && r.days != null){
          const b = dong1.querySelector('.bang');
          if (b) b.textContent = r.days_text ? '= ' + r.days : (b.dataset.loai || '');
        }
        this.data.packs = null;      /* màn gia hạn phải lấy bảng giá mới */
        this.data.depts = null;
        toast('Đã lưu', 'ok');
      }catch(e){ toast(e.message, 'bad'); this.render(); }
    }));
  },

  /* ---------------- mục lớn: đổi tên, kéo thả ---------------- */

  /* kind 'sp' = màn Hàng hoá, 'goi' = màn Gói tập & dịch vụ. */
  wireNhom(kind){
    const root = document.getElementById(kind === 'sp' ? 'hangDs' : 'goiDs');
    if (!root) return;
    const luu = () => this.luuThuTu(kind);
    keoTha(root, {tay: '.keonhom', muc: '.nhomkeo', ds: '.dsnhom', xong: luu});
    keoTha(root, kind === 'sp'
      ? {tay: '.spkeo > .keo', muc: '.spkeo', ds: '.dssp', xong: luu}
      : {tay: '.goikeo > .keo', muc: '.goikeo', ds: '.dsgoi', xong: luu});
    if (kind === 'goi') keoTha(document.getElementById('dvDs'), {tay: '.dvkeo > .keo', muc: '.dvkeo', ds: '.dsdv', xong: luu});

    /* Đổi tên mục: sửa thẳng trên tiêu đề, rời ô là lưu. */
    root.querySelectorAll('.gten').forEach(i => {
      const cu = i.value;
      i.addEventListener('keydown', e => { if (e.key === 'Enter') i.blur(); });
      i.addEventListener('change', async () => {
        const ten = i.value.trim();
        if (!ten || ten === cu){ i.value = cu; return; }
        try{
          await API.call('group_save', {id: Number(i.dataset.gid), kind, name: ten});
          toast('Đã đổi tên mục', 'ok');
          this.data.packs = null; this.data.goods = null;
          this.render();
        }catch(e){ i.value = cu; toast(e.message, 'bad'); }
      });
    });
  },

  /* Đọc thứ tự ngay trên màn hình rồi gửi cả bảng một lượt. */
  async luuThuTu(kind){
    const root = document.getElementById(kind === 'sp' ? 'hangDs' : 'goiDs');
    const con = kind === 'sp' ? '.spkeo' : '.goikeo';
    const groups = [...root.querySelectorAll('.nhomkeo')].map(g => ({
      id: Number(g.dataset.gid),
      items: [...g.querySelectorAll(con)].map(x => Number(x.dataset.id))
    }));
    const d = {kind, groups};
    if (kind === 'goi') d.services = [...document.querySelectorAll('#dvDs .dvkeo')].map(x => Number(x.dataset.id));
    try{
      await API.call('catalog_order', d);
      toast('Đã lưu thứ tự', 'ok');
      this.data.packs = null; this.data.goods = null;
      /* Vẽ lại để số món mỗi mục và nút xoá mục trống cập nhật theo. */
      this.render();
    }catch(e){ toast(e.message, 'bad'); this.render(); }
  },

  /* ---------------- bấm nút ---------------- */

  gymClick(el, act){
    const id = Number(el.dataset.id);
    const viec = {
      /* hội viên */
      /* memLuuY giữ chế độ đang xem: '' | 'luuy' | 'no' (tên cũ, giờ không chỉ là lưu ý). */
      memMode: () => { this.memLuuY = ['luuy', 'no'].includes(el.dataset.m) ? el.dataset.m : ''; this.memQ = ''; this.render(); },
      memLoc:  () => { this.memLoc = el.dataset.loc; this.render(); },
      memSap:  () => { this.memQ = ''; this.memLuuY = ''; this.memLoc = el.dataset.loc || 'sap'; this.go('members'); },
      memOpen: () => { this.memId = id; this.msSua = 0; this.memDup = null; this.go('member'); },
      memBack: () => this.go('member'),
      memNew:  () => {
        /* Đã gõ tên mà không ra ai thì điền sẵn chữ đó vào form — đỡ gõ lại. */
        const q = (this.memQ || '').trim();
        const so = /^[\d\s.+]+$/.test(q);
        this.memEditing = {name: so ? '' : q, phone: so ? q : ''};
        this.memDup = null;
        this.go('memberEdit');
      },
      memEdit: () => { this.memEditing = Object.assign({}, this.data.mem.member); this.memDup = null; this.go('memberEdit'); },
      memForce: () => this.luuHoiVien(document.getElementById('memForm'), false, true),
      memChiLuu: () => {
        const f = document.getElementById('memForm');
        if (f.reportValidity()) this.luuHoiVien(f, true);
      },
      memKind: async () => {
        try{ await API.call('member_save', {id: this.memId, kind: el.dataset.k}); this.render(); }
        catch(e){ toast(e.message, 'bad'); }
      },
      memNoFp: async () => {
        const bat = !this.data.mem.member.no_fp;
        try{
          await API.call('member_save', {id: this.memId, no_fp: bat ? 1 : 0});
          toast(bat ? 'Đã đưa vào Khách lưu ý' : 'Đã bỏ đánh dấu', 'ok');
          this.render();
        }catch(e){ toast(e.message, 'bad'); }
      },
      memDel: async () => {
        if (!this.hoiLai(el, 'Xoá cả hồ sơ lẫn lịch sử đóng tiền? Bấm lần nữa', 'Xoá hồ sơ')) return;
        try{ await API.call('member_del', {id: this.memId}); toast('Đã xoá hồ sơ', 'ok'); this.go('members'); }
        catch(e){ toast(e.message, 'bad'); }
      },
      memRenew: () => this.batDauGiaHan(this.data.mem.member),
      fpLay:    async () => {
        const ngon = Number(el.dataset.f);
        const cu = el.textContent;
        if (el.dataset.lai && !API.isManager() && !this.hoiLai(el, `Lấy lại ngón ${ngon + 1}? Bấm lần nữa`, cu)) return;
        el.disabled = true; el.textContent = 'Đặt tay theo hướng dẫn trên màn hình…';
        try{
          await VanTay.lay(this.memId, ngon, buoc => {
            el.textContent = buoc === 'cham' ? '👆 Chạm tay lên đầu đọc một cái…' : 'Đặt tay theo hướng dẫn trên màn hình…';
            VanTay.veKhung();
          });
          toast('Đã lưu vân tay ngón ' + (ngon + 1), 'ok');
          this.render();
        }catch(e){
          el.disabled = false; el.textContent = cu;
          if (!e.trung) return toast(e.message, 'bad');
          /* Vân tay này đã thuộc về khách khác: KHÔNG lưu. Hiện rõ đó là ai để
             nhân viên biết — thường là khách cũ tạo thêm hồ sơ mới, hoặc lấy
             nhầm tay người khác. */
          let k = null;
          try{ k = await API.call('member_get', {id: e.trung}); }catch(x){}
          const m = k && k.member;
          tiengBip(false);
          VanTay.hop(`<div class="vtkq het">
            ${k && k.photo ? `<img class="vtanh" src="${esc(k.photo)}" alt="">` : '<div class="vtanh trong">🙂</div>'}
            <div class="vtto" style="color:var(--bad)">⚠ Vân tay này đã có trong hệ thống</div>
            <div class="vtten">${m ? esc(m.name) : 'Hồ sơ #' + e.trung}</div>
            ${m ? `<div class="vtto ${hanCua(m).cls}">${esc(hanCua(m).dai)}</div>` : ''}
            <div class="dim" style="margin-top:6px">Chưa lưu vân tay. Nếu đây là cùng một người thì dùng hồ sơ cũ (gia hạn ở đó),
              đừng tạo hồ sơ mới. Nếu khác người thì có thể đã lấy nhầm tay — lấy lại.</div>
            <div class="row" style="gap:8px;margin-top:12px;justify-content:center">
              <button class="btn ghost nho" data-vt="dong">Đóng</button>
              <button class="btn pri nho" data-vt="hoso" data-id="${e.trung}">Mở hồ sơ ${m ? esc(m.name) : '#' + e.trung}</button>
            </div>
          </div>`, 60000);
        }
      },
      vtBat:    () => {
        try{ localStorage.setItem('shifthub.vantay', VanTay.batTrenMayNay() ? '0' : '1'); }catch(e){}
        this.render();
      },
      vtNap:    async () => {
        el.disabled = true; el.textContent = 'Đang tải lại…';
        try{ VanTay.tt = VanTay.tt || {}; await VanTay.dongBo(true); toast(`Đã tải ${VanTay.tt.mau} mẫu`, 'ok'); }
        catch(e){ toast(e.message, 'bad'); }
        this.render();
      },
      slNgay:   async () => {
        el.disabled = true; el.textContent = 'Đang sao lưu…';
        try{ const r = await API.call('backup_now'); toast('Đã sao lưu: ' + r.name, 'ok'); }
        catch(e){ toast(e.message, 'bad'); }
        this.render();
      },
      slTai:    async () => {
        const cu = el.textContent; el.disabled = true; el.textContent = 'Đang tải…';
        try{ await API.taiFile('backup_get', {name: el.dataset.n}, el.dataset.n); }
        catch(e){ toast(e.message, 'bad'); }
        el.disabled = false; el.textContent = cu;
      },
      anhMo:    () => this.moCamAnh(),
      anhCu:    async () => {
        el.disabled = true;
        try{ await API.call('member_photo_restore', {id: this.memId}); toast('Đã lấy lại ảnh cũ', 'ok'); this.render(); }
        catch(e){ el.disabled = false; toast(e.message, 'bad'); }
      },
      anhChup:  () => this.chupAnh(),
      anhThoi:  () => { this.tatCam(); const b = document.getElementById('anhCam'); if (b) b.innerHTML = ''; },
      anhXoa:   async () => {
        if (!this.hoiLai(el, 'Xoá ảnh? Bấm lần nữa', 'Xoá ảnh')) return;
        try{ await API.call('member_photo_del', {id: this.memId}); toast('Đã xoá ảnh', 'ok'); this.render(); }
        catch(e){ toast(e.message, 'bad'); }
      },
      fpDel:    async () => {
        if (!this.hoiLai(el, 'Xoá mẫu vân tay? Bấm lần nữa', '×')) return;
        try{ await API.call('member_fp_del', {id: this.memId, finger: Number(el.dataset.f)}); toast('Đã xoá mẫu vân tay', 'ok'); this.render(); }
        catch(e){ toast(e.message, 'bad'); }
      },
      memAddon: async () => {
        if (!await this.daNhanCa()) return;
        try{ await this.layGoi(true); }catch(e){ return toast(e.message, 'bad'); }
        const dau = this.data.packs.find(p => p.kind !== 'goi');
        this.dv = {pid: dau ? dau.id : 0, days: null, price: null, method: 'cash', note: '', from: ''};
        this.go('addon');
      },
      msPt:    async () => {
        el.closest('.ptgat').querySelectorAll('button').forEach(b => b.disabled = true);
        try{ await API.call('membership_method', {id, method: el.dataset.m});
             toast(`Đã đổi sang ${el.dataset.m === 'cash' ? 'tiền mặt' : 'chuyển khoản'} — két tính lại theo`, 'ok'); this.render(); }
        catch(e){ toast(e.message, 'bad'); this.render(); }
      },
      msEdit:  async () => {
        if (id) try{ await this.layGoi(); }catch(e){}
        this.msSua = id; document.getElementById('view').innerHTML = Views.member(this.data.mem, id, this.data.packs); this.wireMember();
      },
      msSave:  async () => {
        const g = document.getElementById('msGoi'), gia = document.getElementById('msGia'), ch = document.getElementById('msChenh');
        if (gia && !gia.value.trim()) return toast('Chưa nhập số tiền', 'bad');
        try{
          const r = await API.call('membership_save', {id, start_date: document.getElementById('msStart').value,
                                             end_date: document.getElementById('msEnd').value,
                                             package_id: g ? Number(g.value) : 0,
                                             ...(gia ? {price: gia.value.trim() === '0' ? 0 : doiTien(gia.value)} : {}),
                                             chenh: ch ? ch.value : ''});
          this.msSua = 0; this.data.packs = null;
          toast(r.shifted ? `Đã lưu — dời theo ${r.shifted} gói mua nối sau` : 'Đã lưu', 'ok'); this.render();
        }catch(e){ toast(e.message, 'bad'); }
      },
      msDel: async () => {
        if (!this.hoiLai(el, '✓?', '×')) return;
        try{ const r = await API.call('membership_del', {id});
             toast(r.shifted ? `Đã xoá — dời lại ${r.shifted} gói mua nối sau` : 'Đã xoá', 'ok'); this.render(); }
        catch(e){ toast(e.message, 'bad'); }
      },
      holdEnd: async () => {
        if (!this.hoiLai(el, 'Bấm lần nữa để kết thúc bảo lưu', 'Khách đi tập lại hôm nay')) return;
        try{ const r = await API.call('hold_end', {id}); toast(`Đã kết thúc bảo lưu — hạn rút lại ${r.days_back} ngày`, 'ok'); this.render(); }
        catch(e){ toast(e.message, 'bad'); }
      },
      pickPack: () => {
        this.docRenew();
        if (this.rn.pid !== id) this.rn.price = null;   /* đổi gói thì lấy giá của gói mới */
        this.rn.pid = id;
        this.veRenew();
        const the = document.getElementById('camBox');       /* gói HSSV: đưa chỗ gửi ảnh thẻ vào giữa màn */
        if (the) the.scrollIntoView({block: 'center', behavior: 'smooth'});
      },
      pickPay: () => { this.docRenew(); this.rn.method = el.dataset.m; this.veRenew(); },
      rnSave: async () => {
        this.docRenew();
        const g = this.data.packs.find(p => p.id === this.rn.pid);
        if (!g) return toast('Chọn gói trước', 'warn');
        const tienO = document.getElementById('rnPrice').value.trim();
        if (!this.rn.method && (tienO === '' ? g.price : this.rn.price)) return toast('Khách trả tiền mặt hay chuyển khoản?', 'warn');
        const hv = this.memId;
        el.disabled = true;
        try{
          const r = await API.callMotLan('membership_add', {
            member_id: this.memId, package_id: g.id, start_date: this.rn.start,
            price: tienO === '' ? undefined : this.rn.price, free: tienO === '0',
            method: this.rn.method || 'cash', note: this.rn.note, card_photo: g.hssv && this.rn.card ? this.rn.card : undefined,
            card_zalo: g.hssv && !this.rn.card && this.rn.zalo ? 1 : undefined
          }, this.rn);
          this.rn.card = null; this.rn.zalo = false;
          toast(`${r.price ? 'Đã thu ' + dong(r.price) : 'Đã lưu, không thu tiền'} — hết hạn ${ngayDep(r.end_date)}`, 'ok');
          /* Mạng chậm, người ta đã sang màn khác thì đừng kéo về hồ sơ. */
          if (this.tab === 'renew' && this.memId === hv) this.go('member');
        }catch(e){ this.loiThu(e, el, () => { if (this.tab === 'renew' && this.memId === hv) this.veRenew(); }); }
      },
      pickDv: () => {
        this.docAddon();
        if (this.dv.pid !== id){ this.dv.days = null; this.dv.price = null; }
        this.dv.pid = id;
        this.veAddon();
      },
      dvPay:  () => { this.docAddon(); this.dv.method = el.dataset.m; this.veAddon(); },
      dvSave: async () => {
        this.docAddon();
        const g = this.data.packs.find(p => p.id === this.dv.pid);
        const chu = this.dv.days != null ? this.dv.days : String(g.days);
        if (!soNgay(chu)) return toast('Nhập số ngày', 'warn');
        const hv = this.memId;
        el.disabled = true;
        try{
          const r = await API.callMotLan('service_add', {
            member_id: this.memId, package_id: g.id, days: chu,
            hold_from: g.kind === 'baoluu' ? (this.dv.from || homNay()) : undefined,
            price: this.dv.price || 0, method: this.dv.method, note: this.dv.note
          }, this.dv);
          toast(g.kind === 'baoluu' ? `Đã bảo lưu ${r.days} ngày — hạn mới ${ngayDep(r.end_date)}`
                                    : `Đã cộng ${r.days} ngày — hạn mới ${ngayDep(r.end_date)}`, 'ok');
          if (this.tab === 'addon' && this.memId === hv) this.go('member');
        }catch(e){ this.loiThu(e, el, () => { if (this.tab === 'addon' && this.memId === hv) this.veAddon(); }); }
      },
      /* tập quá hạn */
      odGhi: async () => {
        el.disabled = true;
        try{
          const r = await API.call('overdue_visit', {member_id: this.memId});
          toast(r.already ? 'Hôm nay đã ghi rồi' : `Đã ghi tập quá hạn lần ${r.od.n}/${r.od.max} — nhắc khách gia hạn`, 'ok');
          this.render();
        }catch(e){ el.disabled = false; toast(e.message, 'bad'); }
      },
      odDel: async () => {
        if (!this.hoiLai(el, '✓?', '×')) return;
        try{ await API.call('overdue_del', {id}); toast('Đã huỷ lần tập quá hạn', 'ok'); this.render(); }
        catch(e){ toast(e.message, 'bad'); }
      },
      /* camera thẻ HSSV */
      camMo:   () => this.moCam(),
      camChup: () => this.chupCam(),
      camThoi: () => this.veRenew(),
      camXoa:  () => { this.docRenew(); this.rn.card = null; this.rn.zalo = false; this.veRenew(); },
      /* Ảnh thẻ gửi vào nhóm Zalo của quán thay vì chụp trong app. */
      zaloGui: () => { this.docRenew(); this.rn.card = null; this.rn.zalo = true; this.veRenew(); },
      zaloChep: async () => {
        const m = this.data.mem.member;
        const g = this.data.packs.find(p => p.id === this.rn.pid);
        const chu = `Thẻ HSSV — ${m.name}${g ? ' — ' + g.name : ''}`;
        try{ await navigator.clipboard.writeText(chu); toast('Đã chép: ' + chu + ' — dán vào Zalo kèm ảnh', 'ok'); }
        catch(e){ toast('Không chép được — gõ tay tên khách vào Zalo nhé', 'warn'); }
      },
      /* công nợ */
      noBat: async () => {
        const m = this.data.mem.member;
        try{
          await API.call('member_save', {id: this.memId, debt_ok: m.debt_ok ? 0 : 1});
          toast(m.debt_ok ? 'Đã tắt ghi nợ cho khách này' : 'Đã cho ghi nợ', 'ok');
          this.render();
        }catch(e){ toast(e.message, 'bad'); }
      },
      noTraMo: async () => {
        if (!await this.daNhanCa()) return;
        this.phieuNo = {};
        this.noPt = 'cash';
        document.getElementById('noTra').innerHTML = Views.noTra(this.data.mem.member, this.noPt);
        const i = document.getElementById('noTien'); i.focus(); i.select();
      },
      noPt: () => {
        this.noPt = el.dataset.m;
        document.querySelectorAll('[data-act="noPt"]').forEach(b => b.classList.toggle('on', b.dataset.m === this.noPt));
      },
      noTraThoi: () => this.render(),
      noTraLuu: async () => {
        const n = doiTien(document.getElementById('noTien').value);
        if (!n) return toast('Nhập số tiền khách trả', 'warn');
        el.disabled = true;
        try{
          const r = await API.callMotLan('debt_pay', {member_id: this.memId, amount: n, method: this.noPt || 'cash'}, this.phieuNo);
          toast(r.debt ? `Đã thu ${dong(n)} — còn nợ ${dong(r.debt)}` : `Đã thu ${dong(n)} — hết nợ`, 'ok');
          this.render();
        }catch(e){ el.disabled = false; toast(e.message, 'bad'); }
      },
      noXoa: async () => {
        if (!this.hoiLai(el, '✓?', '×')) return;
        try{ await API.call(el.dataset.type === 'sale' ? 'sale_del' : 'debt_pay_del', {id}); toast('Đã huỷ', 'ok'); this.render(); }
        catch(e){ toast(e.message, 'bad'); }
      },
      noChon: () => {
        const r = (this.noDs || []).find(x => x.id === id);
        if (r) this.posNo = r;
        this.veGio();
      },
      noBoChon: () => { this.posNo = null; this.veGio(); this.timKhachNo(''); },
      /* duyệt thẻ HSSV */
      fpDaXem: async () => {
        el.disabled = true;
        try{ await API.call('fp_old_review', {id, act: 'ok'}); this.render(); }
        catch(e){ el.disabled = false; toast(e.message, 'bad'); }
      },
      fpKhoiPhuc: async () => {
        if (!this.hoiLai(el, 'Khôi phục mẫu cũ? Bấm lần nữa', el.textContent)) return;
        el.disabled = true;
        try{ await API.call('fp_old_review', {id, act: 'restore'}); toast('Đã khôi phục mẫu vân tay cũ — máy quầy tự nạp lại', 'ok'); this.render(); }
        catch(e){ el.disabled = false; toast(e.message, 'bad'); }
      },
      tdDuyet: async () => {
        const the = el.closest('.thehs');
        const thang = the.querySelector('.tdHan').value;          /* YYYY-MM */
        if (!/^\d{4}-\d{2}$/.test(thang)) return toast('Chọn tháng / năm thẻ hết hạn', 'warn');
        const [y, mo] = thang.split('-').map(Number);
        const han = y + '-' + String(mo).padStart(2, '0') + '-' + String(new Date(y, mo, 0).getDate()).padStart(2, '0');
        el.disabled = true;
        try{ await API.call('card_review', {id, ok: 1, valid_until: han}); toast('Đã duyệt thẻ', 'ok'); this.render(); }
        catch(e){ el.disabled = false; toast(e.message, 'bad'); }
      },
      tdTuChoi: async () => {
        const the = el.closest('.thehs');
        const ly = the.querySelector('.tdLyDo').value.trim();
        if (!ly){ the.querySelector('.tdLyDo').focus(); return toast('Ghi lý do từ chối để lễ tân báo khách', 'warn'); }
        if (!this.hoiLai(el, 'Bấm lần nữa để từ chối', 'Từ chối')) return;
        try{ await API.call('card_review', {id, ok: 0, note: ly}); toast('Đã từ chối thẻ', 'ok'); this.render(); }
        catch(e){ toast(e.message, 'bad'); }
      },
      tdXem: async () => {
        const box = document.getElementById('tdAnh' + id);
        if (box.innerHTML){ box.innerHTML = ''; return; }
        try{ const r = await API.call('card_photo', {id}); box.innerHTML = `<img class="anhthe" src="${r.photo}" alt="Thẻ HSSV" data-act="anhTo">`; }
        catch(e){ toast(e.message, 'bad'); }
      },
      anhTo: () => el.classList.toggle('to'),
      impPreview: () => this.nhapDs(true),
      impSave:    () => this.nhapDs(false),
      pgSave:     () => this.chayPigym(false),
      pgVtSave:   () => this.chayVanTay(false),

      /* bảng đếm tiền nhanh */
      dnCong: () => {
        const v = el.dataset.v;
        const n = Math.max(0, (parseInt(this.demTo[v], 10) || 0) + Number(el.dataset.d));
        if (n) this.demTo[v] = String(n); else delete this.demTo[v];
        const i = document.querySelector(`.dnso[data-v="${v}"]`);
        if (i) i.value = n || '';
        this.veDemNhanh();
      },
      dnXoa: () => {
        if (!tongTo(this.demTo)) return;
        if (!this.hoiLai(el, 'Bấm lần nữa để xoá', 'Xoá hết')) return;
        this.xoaDemTien();
        document.querySelectorAll('.dnso').forEach(i => { i.value = ''; });
        this.veDemNhanh();
      },
      dnDung: () => {
        if (!tongTo(this.demTo)) return toast('Đếm vài loại tờ trước đã', 'warn');
        const nhan = !!this.data.pos.drawer.received;
        const sd = this.gcTuDem();
        this.gc = {mode: nhan ? 'close' : 'open', step: 1, ca: 0, dem: sd.dem, de: '', note: '', to: sd.to, hang: {}, pg: {}, pgSo: '', mid: false};
        this.go('giaoca');
      },

      /* quầy */
      posCat: () => {
        this.posCat = el.dataset.c;
        document.getElementById('view').innerHTML = Views.pos(this.data.pos, this.data.products, this.posCat);
        this.noiDemNhanh();
        this.veGio();
      },
      posAdd: () => {
        if (!this.data.pos.drawer.received && !API.isManager()) return toast('Nhận ca trước rồi mới bán', 'warn');
        if (this.gioKhoa()) return;
        const p = this.data.products.find(x => x.id === id);
        if (!p) return;
        if (!p.price && this.posMethod !== 'free') return toast(`"${p.name}" chưa có giá — nhờ quản lý đặt giá`, 'warn');
        this.cart[id] = (this.cart[id] || 0) + 1;
        this.veGio();
      },
      posQty: () => {
        if (this.gioKhoa()) return;
        this.cart[id] = (this.cart[id] || 0) + Number(el.dataset.d);
        if (this.cart[id] <= 0) delete this.cart[id];
        this.veGio();
      },
      posPay:   () => {
        if (this.gioKhoa()) return;
        this.posMethod = el.dataset.m;
        this.veGio();
        if (this.posMethod === 'debt' && !this.posNo) this.timKhachNo('');
      },
      posClear: () => { if (this.gioKhoa()) return; this.cart = {}; this.phieu = {}; this.posNo = null; this.posTo = ''; this.veGio(); },
      posSell:  () => this.ban(el),
      gioToi:   () => { const c = document.getElementById('cart'); if (c) c.scrollIntoView({behavior: 'smooth', block: 'center'}); },
      chiMo:    () => { this.moChi = !el.parentElement.open; },
      chiLoai:  () => {
        /* Đổi Chi ra / Thu vào mà giữ số đã gõ. */
        const giu = ['chiTien', 'chiLyDo'].map(i => (document.getElementById(i) || {}).value || '');
        this.chiLoai = el.dataset.v; this.moChi = true;
        this.render().then(() => ['chiTien', 'chiLyDo'].forEach((i, n) => { const o = document.getElementById(i); if (o && !o.value) o.value = giu[n]; }));
      },
      chiLuu:   async () => {
        const thu = this.chiLoai === 'thu';
        const tien = doiTien(document.getElementById('chiTien').value);
        const ly = document.getElementById('chiLyDo').value.trim();
        if (!tien) return toast(thu ? 'Nhập số tiền thu vào' : 'Nhập số tiền chi', 'warn');
        if (!ly) return toast(thu ? 'Ghi tiền này ở đâu ra' : 'Ghi chi cho việc gì', 'warn');
        el.disabled = true;
        try{ await API.callMotLan('expense_add', {amount: tien, reason: ly, kind: thu ? 'thu' : 'chi'}, this.phieuChi); this.moChi = false;
             this.chiLoai = 'chi';
             toast(thu ? `Đã ghi thu vào ${dong(tien)}` : `Đã ghi chi ${dong(tien)}`, 'ok'); this.veLai('pos'); }
        catch(e){ el.disabled = false; toast(e.message, 'bad'); }
      },
      dcMo:     () => { this.moDc = !this.moDc; this.render(); },
      dcLuu:    async () => {
        const o = document.getElementById('dcTien');
        const v = o ? o.value.trim() : '';
        if (!v) return toast('Gõ số tiền đầu ca đúng', 'warn');
        const tien = v === '0' ? 0 : doiTien(v);
        el.disabled = true;
        try{ await API.call('cash_adjust', {amount: tien, from: Number(el.dataset.cu),
               reason: (document.getElementById('dcLyDo') || {}).value || ''});
             this.moDc = false; toast(`Đã đặt tiền đầu ca ${dong(tien)}`, 'ok'); this.render(); }
        catch(e){ el.disabled = false; toast(e.message, 'bad'); }
      },
      ketPt:  async () => {
        const tab = this.tab;
        el.disabled = true;
        try{
          await API.call('sale_method', {kind: el.dataset.type, id, at: Number(el.dataset.at), method: el.dataset.m});
          toast(`Đã đổi sang ${el.dataset.m === 'cash' ? 'tiền mặt' : 'chuyển khoản'} — két tính lại theo`, 'ok');
          this.veLai(tab);
        }catch(e){ el.disabled = false; toast(e.message, 'bad'); }
      },
      ketXoa: async () => {
        if (!this.hoiLai(el, '✓?', '×')) return;
        const lenh = {sale: 'sale_del', member: 'membership_del', expense: 'expense_del', income: 'expense_del',
                      adjust: 'expense_del', debtpay: 'debt_pay_del'}[el.dataset.type];
        const tab = this.tab;
        try{ await API.call(lenh, {id, at: Number(el.dataset.at)}); toast('Đã huỷ', 'ok'); this.veLai(tab); }
        catch(e){ toast(e.message, 'bad'); }
      },

      /* giao ca */
      gcMo: () => {
        const sd = this.gcTuDem();
        this.gc = {mode: el.dataset.m, step: 1, ca: 0, dem: sd.dem, de: '', note: '', to: sd.to, hang: {}, pg: {}, pgSo: '', mid: el.dataset.mid === '1'};
        this.go('giaoca');
      },
      gcCa: () => {
        this.gc.ca = id;
        document.querySelectorAll('[data-act="gcCa"]').forEach(b => b.classList.toggle('on', Number(b.dataset.id) === id));
      },
      gcStep: () => this.sangBuoc(Number(el.dataset.s)),
      gcNguoi: () => {
        this.gc.nguoi = id;
        document.querySelectorAll('[data-act="gcNguoi"]').forEach(b => b.classList.toggle('on', Number(b.dataset.id) === id));
      },
      thuBat: async () => {
        try{ const r = await API.call('test_mode', {on: 1}); toast(`Đã bật chế độ thử tới ${gioPhut(r.test_until)}`, 'ok'); this.render(); }
        catch(e){ toast(e.message, 'bad'); }
      },
      thuTat: async () => {
        try{ await API.call('test_mode', {on: 0}); toast('Đã tắt chế độ thử — chặn giờ ca như thường', 'ok'); this.render(); }
        catch(e){ toast(e.message, 'bad'); }
      },
      /* Đổi giữa "hết ca" và "bàn giao giữa ca". */
      gcMid: () => {
        this.docGiaoCa();
        this.gc.mid = el.dataset.v === '1';
        this.veGiaoCa();
      },
      /* Rút két: bấm gợi ý thì điền số để lại. */
      rutChon: () => {
        const de = document.getElementById('gcDe');
        de.value = el.dataset.v === 'het' ? document.getElementById('gcDem').value : oTien(Number(el.dataset.v));
        de.dispatchEvent(new Event('input'));
      },
      rutLuu: () => this.luuRutKet(el),
      pgTich: () => {
        this.docGiaoCa();
        this.gc.pg[id] = !this.gc.pg[id];
        this.veGiaoCa();
      },
      pgTichHet: () => {
        this.docGiaoCa();
        (this.data.pos.pigym || []).forEach(r => { this.gc.pg[r.id] = true; });
        this.veGiaoCa();
      },
      ketXem: () => {
        this.ketXem = el.dataset.v === 'muc' ? 'muc' : 'gio';
        try{ localStorage.setItem('ketXem', this.ketXem); }catch(e){}
        this.render();
      },
      gcKhop: () => {
        const p = (this.data.pos.count_items || []).find(x => x.id === id);
        const row = el.closest('.demdong');
        this.gc.hang[id] = String(p.stock);
        row.querySelector('.demo').value = p.stock;
        this.toDongDem(row);
        this.demTiep(row.querySelector('.demo'));
      },
      gcKhopHet: () => {
        document.querySelectorAll('.demdong').forEach(row => {
          const pid = row.dataset.id;
          if (this.gc.hang[pid] !== undefined && this.gc.hang[pid] !== '') return;
          const p = this.data.pos.count_items.find(x => x.id === Number(pid));
          this.gc.hang[pid] = String(p.stock);
          row.querySelector('.demo').value = p.stock;
          this.toDongDem(row);
        });
      },
      gcLuu: () => this.luuGiaoCa(el),
      closeOpen: () => { this.closeBack = this.tab === 'closeDay' ? 'closeDay' : 'revenue'; this.closeId = id; this.go('closeView'); },
      cdMo:      () => { this.cdDate = ''; this.go('closeDay'); },
      cdNgay:    () => { if (el.dataset.d){ this.cdDate = el.dataset.d; this.render(); } },

      /* hàng hoá */
      prodOpen: () => { this.prodId = id; this.prodCat = el.dataset.cat || ''; this.go('prodEdit'); },
      grpNew: async () => {
        const k = el.dataset.k;
        const co = [...document.querySelectorAll('.gten')].map(i => i.value);
        let ten = 'Mục mới', n = 2;
        while (co.includes(ten)) ten = 'Mục mới ' + n++;
        try{
          const r = await API.call('group_save', {kind: k, name: ten});
          this.data.packs = null; this.data.goods = null;
          await this.render();
          /* Mở sẵn ô tên của mục vừa thêm để gõ luôn. */
          const i = document.querySelector(`.gten[data-gid="${r.id}"]`);
          if (i){ i.scrollIntoView({block: 'center'}); i.focus(); i.select(); }
        }catch(e){ toast(e.message, 'bad'); }
      },
      grpDel: async () => {
        const n = Number(el.dataset.n) || 0, loai = this.tab === 'goods' ? 'món' : 'gói';
        if (!this.hoiLai(el, n ? `Xoá mục + ${n} ${loai}? Bấm lần nữa` : 'Xoá mục?', '×')) return;
        try{ await API.call('group_del', {id, count: n}); toast(n ? `Đã xoá mục và ${n} ${loai}` : 'Đã xoá mục', 'ok');
             this.data.packs = null; this.data.goods = null; this.render(); }
        catch(e){ toast(e.message, 'bad'); }
      },
      prodDel: async () => {
        if (!this.hoiLai(el, 'Xoá món? Bấm lần nữa', '×')) return;
        try{ await API.call('product_del', {id}); toast('Đã xoá món', 'ok'); this.data.goods = null; this.render(); }
        catch(e){ toast(e.message, 'bad'); }
      },
      packDel: async () => {
        if (!this.hoiLai(el, 'Xoá gói? Bấm lần nữa', '×')) return;
        try{ await API.call('package_del', {id}); toast('Đã xoá gói', 'ok'); this.data.packs = null; this.render(); }
        catch(e){ toast(e.message, 'bad'); }
      },
      khoNhap:  () => this.kho('nhap', 'khoNhap', el),
      khoKiem:  () => this.kho('kiem', 'khoKiem', el),

      /* gói & bộ phận */
      packNew: async () => {
        const k = el.dataset.k;
        const mau = {goi: ['Gói mới', 31], baoluu: ['Bảo lưu', 30], congngay: ['Cộng ngày', 7]}[k];
        try{ await API.call('package_save', {name: mau[0], days: mau[1], price: 0, kind: k, grp: el.dataset.grp || ''}); this.data.packs = null; this.render(); }
        catch(e){ toast(e.message, 'bad'); }
      },
      deptNew: async () => {
        try{ await API.call('dept_save', {name: 'Bộ phận ' + (document.querySelectorAll('.dp.oten').length + 1)});
             this.data.depts = null; this.render(); }
        catch(e){ toast(e.message, 'bad'); }
      },
      deptDel: async () => {
        if (!this.hoiLai(el, '✓?', '×')) return;
        try{ await API.call('dept_del', {id}); this.data.depts = null; toast('Đã xoá', 'ok'); this.render(); }
        catch(e){ toast(e.message, 'bad'); }
      },
    }[act];
    if (!viec) return false;
    viec();
    return true;
  },

  gymSubmit(e){
    const id = e.target.getAttribute('id');
    if (id === 'memForm'){ e.preventDefault(); this.luuHoiVien(e.target, false); return true; }
    if (id === 'prodForm'){ e.preventDefault(); this.luuMon(e.target); return true; }
    return false;
  },

  async luuMon(form){
    const f = new FormData(form);
    const d = {id: this.prodId || 0, name: f.get('name'), category: f.get('category'),
               price: doiTien(f.get('price')), cost: doiTien(f.get('cost')),
               sell: f.get('sell') ? 1 : 0, count_shift: f.get('count_shift') ? 1 : 0,
               active: this.prodId ? (f.get('active') ? 1 : 0) : 1};
    if (!this.prodId) d.stock = parseInt(f.get('stock'), 10) || 0;
    if (this._dangLuuMon) return;              /* bấm đúp là ra hai món giống nhau */
    this._dangLuuMon = true;
    try{
      await API.call('product_save', d);
      toast('Đã lưu ' + d.name, 'ok');
      this.go('goods');
    }catch(e){ toast(e.message, 'bad'); }
    finally{ this._dangLuuMon = false; }
  },

  async kho(kind, o, nut){
    const v = document.getElementById(o).value.trim();
    if (v === '') return toast('Nhập số lượng', 'warn');
    if (nut) nut.disabled = true;           /* bấm đúp là nhập kho hai lần */
    try{
      const r = await API.callMotLan('stock_add', {product_id: this.prodId, kind, qty: parseInt(v, 10) || 0}, this.phieuKho);
      toast(kind === 'nhap' ? `Đã nhập — kho còn ${r.stock}` : `Đã đặt kho = ${r.stock} (lệch ${r.diff > 0 ? '+' : ''}${r.diff})`, 'ok');
      this.data.goods = null;
      this.render();
    }catch(e){ if (nut) nut.disabled = false; toast(e.message, 'bad'); }
  },

  noiPigym(){
    const f = document.getElementById('pgFile');
    if (!f) return;
    f.addEventListener('change', async () => {
      const file = f.files && f.files[0];
      if (!file) return;
      let d;
      try{ d = JSON.parse(await file.text()); }catch(e){ d = null; }
      if (d && d.src === 'pigym-vt' && Array.isArray(d.fps)){
        this.pg = {vt: {fps: d.fps, photos: d.photos || []}, made: d.made};
        return this.chayVanTay(true);
      }
      if (!d || d.src !== 'pigym' || !Array.isArray(d.members)){
        this.pg = {err: 'File này không phải file nhập piGym.'};
        return this.render();
      }
      this.pg = {members: d.members, made: d.made, full: !!d.full, packages: d.packages || [], products: d.products || []};
      this.chayPigym(true);
    });
  },

  /* Gửi từng phần 500 khách: file đủ 5.000 khách mà gửi một lần thì máy
     chủ dễ quá giờ, đứt giữa chừng không biết đã ghi tới đâu. Từng phần ghi
     trọn vẹn; đứt thì chọn lại file nhập tiếp — phần đã vào tự được bỏ qua. */
  async chayPigym(xem){
    const pg = this.pg, ds = pg.members, n = 500;
    const kq = {add: 0, merge: 0, skip: 0, ms: 0, active: 0, rows: [], upd: 0, ms_add: 0, ms_del: 0, keep: 0, changed: [], saved: !xem};
    try{
      if ((pg.packages || []).length + (pg.products || []).length && !(pg.cat && (pg.cat.done || pg.cat.saved))){
        pg.busy = xem ? 'Đang đọc thử gói tập và hàng hoá…' : 'Đang nhập gói tập và hàng hoá…';
        pg.kq = null; this.render();
        pg.cat = await API.call('pigym_catalog', {packages: pg.packages, products: pg.products, preview: xem});
        if (!xem){ this.data.packs = null; this.data.goods = null; }
      }
      for (let i = 0; i < ds.length; i += n){
        pg.busy = `${xem ? 'Đang đọc thử' : 'Đang nhập'}… ${Math.min(i + n, ds.length)}/${ds.length} khách`;
        pg.kq = null; this.render();
        const r = await API.call('pigym_import', {members: ds.slice(i, i + n), preview: xem, full: !!pg.full});
        for (const k of ['add', 'merge', 'skip', 'ms', 'active', 'upd', 'ms_add', 'ms_del', 'keep']) kq[k] += r[k] || 0;
        kq.rows.push(...r.rows);
        kq.changed.push(...(r.changed || []));
      }
      pg.err = '';
    }catch(e){ pg.err = e.message + (xem ? '' : ' — chọn lại file để nhập tiếp, phần đã vào sẽ tự bỏ qua.'); }
    pg.busy = ''; pg.kq = kq;
    if (!xem && !pg.err) toast(`Đã nhập ${kq.add + kq.merge} khách${kq.upd ? `, cập nhật ${kq.upd} khách` : ''} từ piGym`, 'ok');
    this.render();
  },

  /* Vân tay gửi 1000 mẫu / lần, ảnh 60 tấm / lần (~1,5MB). Xem trước chỉ
     gửi mã ảnh. Đứt giữa chừng thì chọn lại file — phần đã vào tự bỏ qua. */
  async chayVanTay(xem){
    const pg = this.pg, vt = pg.vt;
    const kq = {fp_add: 0, fp_have: 0, fp_none: 0, fp_bad: 0, ph_add: 0, ph_have: 0, ph_none: 0, ph_bad: 0, none: [], saved: !xem};
    const cong = r => {
      for (const k of Object.keys(kq)) if (typeof kq[k] === 'number') kq[k] += r[k] || 0;
      if (kq.none.length < 30) kq.none.push(...r.none);
    };
    try{
      for (let i = 0; i < vt.fps.length; i += 1000){
        pg.busy = `${xem ? 'Đang đọc thử' : 'Đang nhập'} vân tay… ${Math.min(i + 1000, vt.fps.length)}/${vt.fps.length}`;
        pg.vtKq = null; this.render();
        cong(await API.call('pigym_vantay', {fps: vt.fps.slice(i, i + 1000), preview: xem}));
      }
      if (xem) cong(await API.call('pigym_vantay', {photos: vt.photos.map(r => [r[0], '']), preview: true}));
      else for (let i = 0; i < vt.photos.length; i += 60){
        pg.busy = `Đang nhập ảnh… ${Math.min(i + 60, vt.photos.length)}/${vt.photos.length}`;
        pg.vtKq = null; this.render();
        cong(await API.call('pigym_vantay', {photos: vt.photos.slice(i, i + 60), preview: false}));
      }
      pg.err = '';
    }catch(e){ pg.err = e.message + (xem ? '' : ' — chọn lại file để nhập tiếp, phần đã vào sẽ tự bỏ qua.'); }
    pg.busy = ''; pg.vtKq = kq;
    if (!xem && !pg.err) toast(`Đã nhập ${kq.fp_add} vân tay + ${kq.ph_add} ảnh`, 'ok');
    this.render();
  },

  async nhapDs(xem){
    const t = document.getElementById('impText');
    this._impText = t ? t.value : this._impText;
    if (!(this._impText || '').trim()) return toast('Dán danh sách vào ô trước', 'warn');
    try{
      this.data.imp = await API.call('member_import', {text: this._impText, preview: xem});
      if (!xem){ toast(`Đã nhập ${this.data.imp.add} người mới, cập nhật ${this.data.imp.update}`, 'ok'); this._impText = ''; }
      this.render();
    }catch(e){ toast(e.message, 'bad'); }
  },
});
