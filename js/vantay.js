/* Vân tay ở máy quầy.

   Trên máy tính quầy chạy một chương trình nhỏ ("Máy vân tay quầy", file
   VanTayQuay.ps1) giữ đầu đọc SecuGen và toàn bộ mẫu vân tay trong bộ nhớ,
   nghe ở http://127.0.0.1:8732. Trang web nói chuyện với nó:
     - lúc đầu (và khi có mẫu mới / khách gia hạn) gửi bộ mẫu sang — máy chủ
       xếp khách còn hạn lên đầu nên khách đang tập được nhận ra nhanh nhất;
     - rồi hỏi /quet liên tục: chương trình chờ tối đa 5 giây cho người đặt
       tay, so mẫu, trả về khách nào;
     - khớp thì hỏi máy chủ (fp_hit) — ghi lượt vào + lấy ảnh, hạn, nợ — và
       bật một khung to giữa màn hình, đang ở màn nào cũng thấy.

   Chỉ chạy ở máy quầy (vai counter), hoặc máy của chủ / quản lý đã bật
   "Máy này có đầu đọc vân tay" — điện thoại nhân viên không bao giờ gọi
   tới 127.0.0.1 (trình duyệt sẽ hỏi quyền "mạng cục bộ" vô cớ).        */

const VanTay = {
  url: 'http://127.0.0.1:8732',
  chay: false,        /* vòng quét đang chạy */
  tt: null,           /* trạng thái chương trình quầy: {may, mau, ver} — null = chưa thấy */
  verMayChu: '',
  luc: 0,             /* lần cuối hỏi máy chủ dấu bộ mẫu */
  dung: 0,            /* > 0: tạm dừng quét (đang lấy vân tay) */
  dangQuet: null,     /* promise của lượt /quet đang chờ */
  cuoi: null,         /* lần khớp gần nhất (để màn Máy vân tay hiện) */

  batTrenMayNay(){
    try{ return localStorage.getItem('shifthub.vantay') === '1'; }catch(e){ return false; }
  },
  duocDung(){
    if (!API.token || !API.user) return false;
    if (API.user.role === 'counter') return true;
    return API.isManager() && this.batTrenMayNay();
  },
  san(){ return !!(this.tt && this.tt.may); },

  async goi(duong, than, ms){
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), ms || 4000);
    try{
      const r = await fetch(this.url + duong, {method: 'POST', body: than || '', signal: ctl.signal,
        headers: {'Content-Type': 'text/plain'}});
      return await r.json();
    }finally{ clearTimeout(t); }
  },

  /* Bộ mẫu ở chương trình quầy có khớp với máy chủ không — lệch thì gửi lại. */
  async dongBo(ep){
    if (!ep && Date.now() - this.luc < 60000 && this.tt.ver === this.verMayChu && this.verMayChu) return;
    this.luc = Date.now();
    const v = await API.call('fp_templates', {check: 1});
    this.verMayChu = v.version;
    if (this.tt.ver === v.version && !ep) return;
    this.veChip('Đang tải mẫu vân tay…');
    const d = await API.call('fp_templates');
    const than = d.rows.map(r => r[0] + '\t' + r[1] + '\t' + r[2]).join('\n');
    const r = await this.goi('/nap?v=' + encodeURIComponent(d.version), than, 30000);
    this.tt.mau = r.mau; this.tt.ver = r.ver; this.verMayChu = d.version;
    this.tt.active = d.active;
  },

  async vong(){
    if (this.chay) return;
    this.chay = true;
    let loiLienTiep = 0;
    while (this.duocDung()){
      try{
        if (!this.tt || loiLienTiep) this.tt = await this.goi('/trangthai', '', 3000);
        await this.dongBo(false);
        loiLienTiep = 0;
        this.veChip();
        if (this.dung > 0 || !this.tt.may){ await ngu(this.tt.may ? 400 : 5000); if (!this.tt.may) this.tt = null; continue; }
        this.dangQuet = this.goi('/quet', '', 90000);
        const r = await this.dangQuet;
        this.dangQuet = null;
        if (r.ok) await this.khop(r);
        else if (r.code === 'khong_khop') this.khongKhop(r);
        else if (r.code === 'khong_may'){ this.tt.may = false; this.veChip(); await ngu(5000); this.tt = null; }
        else if (r.code === 'loi') await ngu(1500);
      }catch(e){
        this.dangQuet = null;
        this.tt = null; loiLienTiep++;
        this.veChip();
        await ngu(Math.min(15000, 3000 * loiLienTiep));
      }
    }
    this.chay = false;
    this.tt = null;
    this.veChip();
  },

  async khop(r){
    this.cuoi = Object.assign({luc: Date.now()}, r);
    let d;
    try{ d = await API.call('fp_hit', {member_id: r.member_id}); }
    catch(e){ return toast(e.message, 'bad'); }
    this.cuoi.ten = d.member.name;
    this.hienKhach(d, r);
  },

  khongKhop(r){
    this.cuoi = Object.assign({luc: Date.now(), ten: ''}, r);
    tiengBip(false);
    this.hop(`<div class="vtkq khong">
      <div class="vtto">🖐 Không nhận ra vân tay</div>
      <div class="dim">Đặt lại ngón tay ngay giữa mặt kính, ấn nhẹ — hoặc tìm khách bằng tên ở tab Hội viên.</div>
    </div>`, 4500);
  },

  /* Khung thông tin khách: ảnh to, tên, hạn, nợ. Tự tắt sau 12 giây. */
  hienKhach(d, r){
    const m = d.member, h = hanCua(m);
    const conHan = m.left != null && m.left > 0 || !!m.hold_to;
    tiengBip(conHan && !m.debt);
    this.hop(`<div class="vtkq ${conHan ? 'ok' : 'het'}">
      ${d.photo ? `<img class="vtanh" src="${esc(d.photo)}" alt="">` : '<div class="vtanh trong">🙂</div>'}
      <div class="vtten">${esc(m.name)}</div>
      <div class="vtto ${h.cls}">${esc(h.dai)}</div>
      ${m.end_date ? `<div class="dim">tập được tới hết ngày ${ngayDep(congNgay(m.end_date, -1))}${m.package_name ? ' · ' + esc(m.package_name) : ''}</div>` : ''}
      ${m.debt ? `<div class="vtno">📒 Đang nợ ${dong(m.debt)}</div>` : ''}
      ${m.kind === 'kho' ? '<div class="badge bad" style="margin-top:6px">⚠ Khách khó</div>' : ''}
      ${m.note ? `<div class="dim" style="margin-top:6px">📝 ${esc(m.note)}</div>` : ''}
      <div class="dim" style="margin-top:8px">${d.again ? 'Đã quét lúc nãy — không tính thêm lượt'
        : `${conHan ? 'Đã ghi lượt vào' : 'Đã ghi lượt quét (chưa gia hạn)'} · hôm nay ${d.today} lượt`}</div>
      <div class="row" style="gap:8px;margin-top:12px;justify-content:center">
        <button class="btn ghost nho" data-vt="dong">Đóng</button>
        <button class="btn ${conHan ? '' : 'pri '}nho" data-vt="hoso" data-id="${m.id}">${conHan ? 'Mở hồ sơ' : 'Mở hồ sơ để gia hạn'}</button>
      </div>
    </div>`, conHan ? 12000 : 30000);
  },

  hop(html, ms){
    let o = document.getElementById('vtHop');
    if (!o){
      o = document.createElement('div');
      o.id = 'vtHop';
      document.body.appendChild(o);
      o.addEventListener('click', e => {
        const b = e.target.closest('[data-vt]');
        if (e.target === o || (b && b.dataset.vt === 'dong')) return this.dongHop();
        if (b && b.dataset.vt === 'hoso'){
          this.dongHop();
          App.memId = Number(b.dataset.id); App.msSua = 0;
          App.go('member');
        }
      });
    }
    o.innerHTML = html;
    o.hidden = false;
    clearTimeout(this._tat);
    this._tat = setTimeout(() => this.dongHop(), ms);
  },
  dongHop(){ const o = document.getElementById('vtHop'); if (o) o.hidden = true; },

  /* Chấm nhỏ góc màn hình: chương trình quầy có chạy không, bao nhiêu mẫu. */
  veChip(chu){
    let c = document.getElementById('vtChip');
    if (!this.duocDung()){ if (c) c.remove(); return; }
    if (!c){
      c = document.createElement('button');
      c.id = 'vtChip';
      c.addEventListener('click', () => App.go('vanTay'));
      document.body.appendChild(c);
    }
    const tt = this.tt;
    c.className = tt && tt.may ? 'ok' : 'bad';
    c.textContent = chu || (!tt ? '🖐 Chưa mở chương trình vân tay'
      : !tt.may ? '🖐 Không thấy đầu đọc — kiểm tra dây USB'
      : `🖐 ${(tt.mau || 0).toLocaleString('vi-VN')} mẫu${this.dung ? ' · đang lấy vân tay' : ''}`);
    if (App.tab === 'vanTay' && !chu) App.veVanTay && App.veVanTay();
  },

  /* Lấy vân tay mới cho khách: dừng vòng quét, chờ lượt /quet đang dở xong,
     mở cửa sổ hướng dẫn của SecuGen trên máy quầy (đặt tay vài lần). */
  async lay(mid, ngon){
    if (!this.san()) throw new Error('Chưa thấy chương trình vân tay ở máy này.');
    this.dung++;
    this.veChip();
    try{
      if (this.dangQuet) await this.dangQuet.catch(() => {});
      const r = await this.goi('/lay', '', 180000);
      if (!r.ok) throw new Error(r.code === '513' || r.code === '514' ? 'Đã huỷ lấy vân tay.' : (r.error || 'Chưa lấy được vân tay.'));
      if (r.trung >= 0 && r.trung !== mid){
        const e = new Error(`Vân tay này giống mẫu của một khách khác (hồ sơ #${r.trung}) — kiểm tra lại, có thể lấy nhầm tay người khác.`);
        e.trung = r.trung;
        throw e;
      }
      const s = await API.call('member_fp_save', {id: mid, finger: ngon, fir: r.fir});
      await this.goi('/them?v=' + encodeURIComponent(s.version), mid + '\t' + ngon + '\t' + r.fir, 5000);
      this.tt.mau = (this.tt.mau || 0) + 1;
      this.tt.ver = this.verMayChu = s.version;
      return s;
    }finally{
      this.dung--;
      this.veChip();
    }
  },
};

function ngu(ms){ return new Promise(r => setTimeout(r, ms)); }

/* Tiếng bíp: cao = mời vào, trầm = có chuyện (hết hạn / nợ / không nhận ra). */
function tiengBip(tot){
  try{
    const a = VanTay._am || (VanTay._am = new (window.AudioContext || window.webkitAudioContext)());
    const o = a.createOscillator(), g = a.createGain();
    o.frequency.value = tot ? 1320 : 330;
    o.type = tot ? 'sine' : 'square';
    g.gain.setValueAtTime(0.12, a.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, a.currentTime + (tot ? 0.18 : 0.45));
    o.connect(g); g.connect(a.destination);
    o.start(); o.stop(a.currentTime + (tot ? 0.2 : 0.5));
  }catch(e){}
}

/* Trình duyệt chỉ cho phát tiếng sau khi người dùng bấm vào trang một lần. */
document.addEventListener('click', () => {
  try{
    if (!VanTay._am) VanTay._am = new (window.AudioContext || window.webkitAudioContext)();
    if (VanTay._am.state === 'suspended') VanTay._am.resume();
  }catch(e){}
}, {capture: true});

/* Tự bật khi vào đúng máy, tự tắt khi đăng xuất. */
setInterval(() => { if (VanTay.duocDung() && !VanTay.chay) VanTay.vong(); else if (!VanTay.duocDung()) VanTay.veChip(); }, 2000);
