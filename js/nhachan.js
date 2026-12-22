/* Nhắc gia hạn (chủ / quản lý): ai sắp hết hạn, ai vừa hết mà chưa quay lại.
   Bấm "Nhắn Zalo" là app chép sẵn tin nhắn, mở đúng khung chat của số đó và
   ghi "đã nhắc" — việc còn lại chỉ là dán và gửi. App KHÔNG tự gửi tin.
   Nạp sau gym.js (dùng dong, hanCua, ngayNgan, ngayGio, congNgay). */

const NHAC_MAU = {
  truoc: 'Chào anh/chị {ten}, gói tập ở Vĩnh Tường Gym của mình {han}. Anh/chị ghé quầy gia hạn để tập tiếp không bị gián đoạn nhé. Cảm ơn anh/chị!',
  sau:   'Chào anh/chị {ten}, gói tập ở Vĩnh Tường Gym của mình {han}. Anh/chị sắp xếp ghé tập tiếp nhé, gia hạn ngay tại quầy hoặc nhắn lại tin này là được. Cảm ơn anh/chị!'
};

/* Tên gọi = chữ cuối trong họ tên, viết hoa chữ đầu ("NGUYỄN THỊ LAN" → "Lan"). */
const tenGoi = ten => {
  const chu = String(ten || '').trim().split(/\s+/).filter(x => !/^[\d(\-.]/.test(x));
  const c = (chu[chu.length - 1] || '').toLocaleLowerCase('vi');
  return c ? c[0].toLocaleUpperCase('vi') + c.slice(1) : '';
};
/* end_date là ngày gói NGỪNG; mọi chỗ khác trong app hiện ngày cuối còn tập
   được (= hôm trước đó). Nhắn khách cũng phải đúng ngày ấy, không thì khách
   nhìn hồ sơ một đằng, tin nhắn một nẻo. */
const ngayCuoi = r => congNgay(r.end_date, -1);
const nhacHan = r => r.left > 1 ? `chỉ còn ${r.left} ngày (tập được tới hết ngày ${ngayNgan(ngayCuoi(r))})`
  : r.left === 1 ? 'hôm nay là ngày tập cuối cùng'
  : r.left === 0 ? `vừa hết hạn hôm qua (${ngayNgan(ngayCuoi(r))})`
  : `đã hết hạn từ ngày ${ngayNgan(ngayCuoi(r))}`;

Object.assign(Views, {

nhacHan(d, c){
  const nhom = {truoc: d.rows.filter(r => r.left > 0), sau: d.rows.filter(r => r.left <= 0)};
  const chua = ds => ds.filter(r => !r.nhac).length;
  const loc = c.loc;
  /* Người vừa bấm nhắc vẫn nằm yên chỗ cũ tới khi tải lại, để không lạc
     mất dòng đang làm dở lúc từ Zalo quay về. */
  const ds = loc === 'xong' ? d.rows.filter(r => r.nhac) : nhom[loc].filter(r => !r.nhac || c.vua[r.id]);
  const chip = (id, ten, n) => `<button class="chip${loc === id ? ' on' : ''}" data-act="nhacLoc" data-v="${id}">${ten} <i>${n}</i></button>`;
  const dong1 = r => {
    const so = String(r.phone || '').replace(/\D/g, '');
    const zalo = /^0\d{9}$/.test(so);
    return `<div class="item nhacdong${r.nhac ? ' xong' : ''}">
      <div class="grow">
        <div class="row" style="gap:8px;align-items:baseline"><b class="grow">${esc(r.name)}</b>
          <span class="badge ${r.left > 0 ? 'warn' : 'bad'}">${hanCua(r).ngan}</span></div>
        <div class="dim">${esc(r.package_name)} · ${r.left > 0 ? 'tập tới' : 'hết'} ${ngayNgan(ngayCuoi(r))}${r.phone ? ' · ' + esc(r.phone) : ''}</div>
        <div class="dim">${r.visits ? `30 ngày qua tập ${r.visits} buổi · gần nhất ${ngayNgan(r.last)}` : '30 ngày qua chưa thấy lượt vào nào'}${r.od ? ` · <b style="color:var(--warn)">đã tập quá hạn ${r.od} buổi</b>` : ''}</div>
        ${r.nhac ? `<div class="nhacda">✓ đã nhắc ${ngayGio(r.nhac.at)} · ${esc(r.nhac.who || '')}
            <button class="lienket" data-act="nhacBo" data-id="${r.id}">bỏ đánh dấu</button></div>` : ''}
        <div class="row nhacnut">
          ${zalo ? `<a class="btn pri nho" data-act="nhacZalo" data-id="${r.id}" href="https://zalo.me/${so}" target="_blank" rel="noopener noreferrer">💬 Nhắn Zalo</a>` : ''}
          ${so ? `<a class="btn ghost nho" data-act="nhacGoi" data-id="${r.id}" href="tel:${so}">📞 Gọi</a>` : '<span class="dim">chưa có số điện thoại</span>'}
          <button class="btn ghost nho" data-act="memOpen" data-id="${r.id}">Hồ sơ</button>
        </div>
      </div></div>`;
  };
  return `<div class="wrap">
    <button class="lui" data-act="tab" data-id="more">‹ Thêm</button>
    <h2>⏰ Nhắc gia hạn</h2>
    <p class="dim" style="margin:2px 0 12px">Bấm “Nhắn Zalo”: tin nhắn được chép sẵn và Zalo mở đúng người đó — bạn chỉ dán rồi gửi.</p>
    ${d.month.nhac ? `<div class="card nhacket">Tháng này đã nhắc <b>${d.month.nhac}</b> người — <b>${d.month.lai}</b> người gia hạn sau khi được nhắc${d.month.tien ? `, thu <b>${dong(d.month.tien)}</b>` : ''}.</div>` : ''}
    <div class="chips dem">${chip('truoc', 'Sắp hết', chua(nhom.truoc))}${chip('sau', 'Mới hết', chua(nhom.sau))}${chip('xong', 'Đã nhắc', d.rows.filter(r => r.nhac).length)}</div>
    <p class="dim" style="margin:-4px 0 10px">${loc === 'truoc' ? `Còn ${d.before} ngày trở xuống, gấp nhất ở trên.` : loc === 'sau' ? `Hết hạn trong ${d.after} ngày gần đây mà chưa gia hạn, mới hết ở trên.` : 'Đã nhắc nhưng chưa thấy gia hạn. Khách gia hạn rồi thì tự biến mất khỏi đây.'}</p>
    <div class="list">${ds.map(dong1).join('') || `<div class="item"><span class="muted">${loc === 'xong' ? 'Chưa nhắc ai trong danh sách này.' : 'Không còn ai cần nhắc ở nhóm này.'}</span></div>`}</div>
    <details class="card nhacmau"${c.mauMo ? ' open' : ''}><summary data-act="nhacMauMo">✏️ Sửa câu nhắn mẫu</summary>
      <p class="dim" style="margin:8px 0">App tự thay <b>{ten}</b> = tên gọi · <b>{han}</b> = “chỉ còn 2 ngày (tập được tới hết ngày 23/12)” · <b>{goi}</b> = tên gói.</p>
      <div class="field"><label>Người sắp hết hạn</label><textarea id="nhacTruoc" rows="4" maxlength="600">${esc(d.mau.truoc || NHAC_MAU.truoc)}</textarea></div>
      <div class="field"><label>Người đã hết hạn</label><textarea id="nhacSau" rows="4" maxlength="600">${esc(d.mau.sau || NHAC_MAU.sau)}</textarea></div>
      <div class="row" style="gap:8px"><button class="btn ghost nho" data-act="nhacMauGoc">Về mẫu gốc</button>
        <button class="btn pri nho grow" data-act="nhacMauLuu">Lưu câu nhắn</button></div>
    </details>
  </div>`;
}
});

Object.assign(App, {
  nhac: {loc: 'truoc', vua: {}, mauMo: false},

  async moNhac(view){
    if (!API.isManager()){ this.tab = 'more'; return this._render(); }
    this.data.nhac = await API.call('renew_list');
    this.nhac.vua = {};
    this.veNhac(view);
  },
  veNhac(view){
    /* Đang sửa dở câu nhắn mà bấm "Nhắn Zalo" ở trên thì giữ lại chữ đang gõ. */
    const o = ['nhacTruoc', 'nhacSau'], do1 = o.map(i => (document.getElementById(i) || {}).value);
    (view || document.getElementById('view')).innerHTML = Views.nhacHan(this.data.nhac, this.nhac);
    if (this.nhac.mauMo) o.forEach((i, n) => { if (do1[n] != null) document.getElementById(i).value = do1[n]; });
  },

  tinNhac(r){
    const m = this.data.nhac.mau, kieu = r.left > 0 ? 'truoc' : 'sau';
    const thay = {ten: tenGoi(r.name), han: nhacHan(r), goi: r.package_name};
    return (m[kieu] || NHAC_MAU[kieu]).replace(/\{(ten|han|goi)\}/g, (_, k) => thay[k]);
  },

  /* Chép NGAY trong cú bấm: chờ thêm một nhịp là iPhone không cho chép nữa. */
  chepChu(chu){
    if (navigator.clipboard && navigator.clipboard.writeText)
      return navigator.clipboard.writeText(chu).then(() => true, () => false);
    const o = document.createElement('textarea');
    o.value = chu; o.style.cssText = 'position:fixed;opacity:0';
    document.body.appendChild(o); o.select();
    let duoc = false;
    try{ duoc = document.execCommand('copy'); }catch(e){}
    o.remove();
    return Promise.resolve(duoc);
  },

  /* Trả về true: để trình duyệt đi tiếp theo liên kết (mở Zalo / gọi điện). */
  nhacAct(act, el){
    const id = Number(el.dataset.id);
    const r = id && this.data.nhac && this.data.nhac.rows.find(x => x.id === id);
    const ghi = async bo => {
      try{
        const k = await API.call('renew_mark', {member_id: id, undo: bo ? 1 : undefined});
        r.nhac = k.nhac; this.nhac.vua[id] = 1;
        if (this.tab === 'nhacHan') this.veNhac();
      }catch(e){ toast(e.message, 'bad'); }
    };
    const viec = {
      nhacLoc:  () => { this.nhac.loc = el.dataset.v; this.nhac.vua = {}; this.veNhac(); },
      nhacZalo: () => {
        this.chepChu(this.tinNhac(r)).then(ok => toast(ok ? 'Đã chép tin nhắn — dán vào Zalo rồi gửi' : 'Máy này không cho chép — gõ tay giúp nhé', ok ? 'ok' : 'warn'));
        ghi(false);
      },
      nhacGoi:  () => { ghi(false); },
      nhacBo:   () => { ghi(true); },
      nhacMauMo: () => { this.nhac.mauMo = !el.parentElement.open; },
      nhacMauGoc: () => { document.getElementById('nhacTruoc').value = NHAC_MAU.truoc; document.getElementById('nhacSau').value = NHAC_MAU.sau; },
      nhacMauLuu: async () => {
        const v = i => document.getElementById(i).value.trim();
        el.disabled = true;
        try{
          const k = await API.call('renew_template', {truoc: v('nhacTruoc') === NHAC_MAU.truoc ? '' : v('nhacTruoc'), sau: v('nhacSau') === NHAC_MAU.sau ? '' : v('nhacSau')});
          this.data.nhac.mau = k.mau; this.nhac.mauMo = false;
          toast('Đã lưu câu nhắn', 'ok'); this.veNhac();
        }catch(e){ el.disabled = false; toast(e.message, 'bad'); }
      }
    };
    if (!viec[act]) return false;
    viec[act]();
    return true;
  }
});
