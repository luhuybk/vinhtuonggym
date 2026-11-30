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
  dongBo(ep){
    /* Một lần nạp mỗi lúc: bấm "Tải lại" đúng lúc vòng quét đang tự nạp thì
       hai bên gửi xen kẽ các phần, chương trình quầy nhận lẫn lộn. */
    if (this._napDo) return this._napDo;
    this._napDo = this._dongBo(ep).finally(() => { this._napDo = null; });
    return this._napDo;
  },
  async _dongBo(ep){
    if (!ep && Date.now() - this.luc < 60000 && this.tt.ver === this.verMayChu && this.verMayChu) return;
    this.luc = Date.now();
    const v = await voiHan(API.call('fp_templates', {check: 1}), 10000);
    this.verMayChu = v.version;
    if (this.tt.ver === v.version && !ep) return;
    this.veChip('Đang tải mẫu vân tay…');
    const d = await voiHan(API.call('fp_templates'), 60000);
    /* Gửi từng phần 800 mẫu, phần nào cũng kiểm đủ số — gửi một cục 3-4MB
       mà đứt giữa chừng thì chương trình quầy chỉ nạp được một nửa. */
    const N = 800;
    const guiHet = async () => {
      let r = null;
      for (let i = 0, phan = 0; phan === 0 || i < d.rows.length; i += N, phan++){
        const ds = d.rows.slice(i, i + N);
        const qs = `?phan=${phan}&uu=${d.uu || 0}&v=${encodeURIComponent(d.version)}${i + N >= d.rows.length ? '&xong=1' : ''}`;
        r = await this.goi('/nap' + qs, ds.map(x => x[0] + '\t' + x[1] + '\t' + x[2]).join('\n'), 30000);
        if (!r.ok || r.nhan !== ds.length) return null;
      }
      return r;
    };
    const r = await guiHet() || await guiHet();     /* hỏng thì gửi lại từ đầu một lần */
    if (!r) throw new Error('Chương trình vân tay nạp thiếu mẫu — mở lại chương trình rồi bấm Tải lại mẫu.');
    if (r.mau !== d.rows.length) throw new Error(`Chương trình vân tay chỉ nhận ${r.mau}/${d.rows.length} mẫu — bấm Tải lại mẫu.`);
    if (!this.tt) return;
    this.tt.mau = r.mau; this.tt.ver = r.ver; this.verMayChu = d.version;
    this.tt.active = d.active; this.tt.uu = d.uu;
    this.veChip();
  },

  async vong(){
    if (this.chay) return;
    this.chay = true;
    let loiLienTiep = 0;
    while (this.duocDung()){
      try{
        if (!this.tt || loiLienTiep) this.tt = await this.goi('/trangthai', '', 3000);
        /* Chương trình quầy chưa có mẫu nào thì phải chờ nạp xong. Đã có rồi thì
           kiểm / nạp lại chạy song song — vòng quét KHÔNG đứng chờ máy chủ
           (chương trình quầy nạp vào bộ đệm, nạp xong mới đổi sang bộ mới). */
        if (!this.tt.mau) await this.dongBo(false);
        else this.dongBo(false).catch(e => console.warn('vân tay: nạp mẫu', e.message));
        loiLienTiep = 0;
        this.veChip();
        if (this.dung > 0 || !this.tt.may){ await ngu(this.tt.may ? 400 : 5000); if (!this.tt.may) this.tt = null; continue; }
        this.dangQuet = this.goi('/quet', '', 90000);
        let r = await this.dangQuet;
        if (r.code === 'tim_tiep'){
          /* Không phải khách đang tập — tìm tiếp trong khách cũ (vài giây). */
          this.hop(`<div class="vtkq khong"><div class="vtto">🔎 Đang tìm trong khách cũ…</div>
            <div class="dim">Không phải khách còn hạn — giữ khách chờ vài giây.</div></div>`, 30000);
          this.dangQuet = this.goi('/timtiep', '', 90000);
          r = await this.dangQuet;
          if (!r.ok) this.dongHop();
        }
        this.dangQuet = null;
        /* Không chờ máy chủ ghi lượt: quét người kế tiếp ngay (giờ cao điểm). */
        if (r.ok) this.khop(r);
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
    const luot = this._luotKhop = (this._luotKhop || 0) + 1;
    try{ d = await voiHan(API.call('fp_hit', {member_id: r.member_id}), 12000); }
    catch(e){ return toast('Nhận ra khách #' + r.member_id + ' nhưng ' + e.message.toLowerCase(), 'bad'); }
    if (luot !== this._luotKhop) return;     /* đã có người quét sau — khung của người đó quan trọng hơn */
    this.cuoi.ten = d.member.name;
    this.hienKhach(d, r);
  },

  khongKhop(r){
    this.cuoi = Object.assign({luc: Date.now(), ten: ''}, r);
    tiengBip(false);
    this.hop(`<div class="vtkq khong">
      <div class="vtto">🖐 Không nhận ra vân tay</div>
      <div class="dim">${r.chat && r.chat < 50 ? 'Ảnh vân tay bị mờ — lau tay / mặt kính, đặt cả đầu ngón và ấn chặt hơn.'
        : 'Đặt lại ngón tay ngay giữa mặt kính, ấn chặt — vẫn không được thì tìm khách bằng tên ở tab Hội viên, rồi lấy lại vân tay.'}</div>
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
function voiHan(p, ms){
  return Promise.race([p, new Promise((_, loi) => setTimeout(() => loi(new Error('Máy chủ trả lời chậm, mạng có vấn đề')), ms))]);
}

/* Máy quầy mở web cả ngày, không ai bấm F5 — có bản web mới thì tự tải lại
   lúc rảnh (không có khung khách, không đang gõ, không đang lấy vân tay). */
const BAN_WEB = (document.querySelector('script[src*="js/vantay.js"]') || {}).src || '';
setInterval(async () => {
  if (!VanTay.duocDung() || !BAN_WEB.includes('?v=')) return;
  try{
    const html = await (await fetch('./?kiemban=' + Date.now(), {cache: 'no-store'})).text();
    const m = html.match(/js\/vantay\.js\?v=([a-z0-9]+)/);
    if (!m || BAN_WEB.endsWith('?v=' + m[1])) return;
    const hop = document.getElementById('vtHop');
    const ban = VanTay.dung > 0 || (hop && !hop.hidden) || ['INPUT', 'TEXTAREA', 'SELECT'].includes((document.activeElement || {}).tagName)
      || App.tab === 'giaoca' || Object.keys(App.cart || {}).length;
    if (!ban) location.reload();
  }catch(e){}
}, 5 * 60000);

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
