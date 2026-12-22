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
  dangLam: '',        /* '' | 'cho' (đầu đọc đang chờ đặt tay) | 'tim' (đang tìm trong khách cũ) */
  ganDay: [],         /* vài lượt quét gần nhất — hiện ở khung trạng thái, bấm mở lại hồ sơ */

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
        const qs = `?phan=${phan}&uu=${d.uu || 0}&uu2=${d.uu2 || 0}&v=${encodeURIComponent(d.version)}${i + N >= d.rows.length ? '&xong=1' : ''}`;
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
    this.tt.active = d.active; this.tt.uu = d.uu; this.tt.uu2 = d.uu2;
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
        NgoaiTuyen.napLai().catch(e => console.warn('mất mạng: tải dữ liệu', e.message));
        loiLienTiep = 0;
        this.veChip();
        if (this.dung > 0 || !this.tt.may){ await ngu(this.tt.may ? 400 : 5000); if (!this.tt.may) this.tt = null; continue; }
        this.dangLam = 'cho'; this.veKhung();
        this.dangQuet = this.goi('/quet', '', 90000);
        let r = await this.dangQuet;
        /* Đang lấy vân tay: lượt chờ quét vừa xong chỉ là chạm tay để giải
           phóng đầu đọc — bỏ kết quả, không ghi lượt vào cho ai. */
        if (this.dung > 0){ this.dangQuet = null; this.dangLam = ''; continue; }
        /* Không phải khách còn hạn — tìm tiếp: vòng 2 khách hết hạn trong 3
           tháng, vòng 3 khách cũ còn lại (chương trình quầy bản cũ: một vòng). */
        for (let lan = 0; r.code === 'tim_tiep' && lan < 3; lan++){
          this.dangLam = 'tim'; this.timVong = r.vong === 3 ? 3 : 2; this.veKhung();
          this.hop(`<div class="vtkq khong"><div class="vtto">🔎 ${this.timVong === 3 ? 'Đang tìm trong khách cũ…' : 'Đang tìm trong khách hết hạn gần đây…'}</div>
            <div class="dim">${this.timVong === 3 ? 'Không phải khách mới hết hạn — giữ khách chờ vài giây.' : 'Không phải khách còn hạn — giữ khách chờ một chút.'}</div></div>`, 30000);
          this.dangQuet = this.goi('/timtiep', '', 90000);
          r = await this.dangQuet;
          if (!r.ok && r.code !== 'tim_tiep') this.dongHop();
        }
        this.dangQuet = null;
        if (r.code !== 'cho') this.dangLam = '';
        /* Không chờ máy chủ ghi lượt: quét người kế tiếp ngay (giờ cao điểm). */
        if (r.ok) this.khop(r);
        else if (r.code === 'mo_ho') this.moHo(r);
        else if (r.code === 'khong_khop') this.khongKhop(r);
        else if (r.code === 'khong_may'){ this.tt.may = false; this.veChip(); await ngu(5000); this.tt = null; }
        else if (r.code === 'loi') await ngu(1500);
      }catch(e){
        this.dangQuet = null; this.dangLam = '';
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
    /* Khách vừa quét còn để tay trên mặt kính: đầu đọc chụp lại đúng người đó
       lần nữa ngay sau. Trong 8 giây thì bỏ qua — không bật lại khung của họ
       đè lên khi khách kế tiếp đang đứng chờ (nhìn như "quét B ra A"). */
    if (!r.chon && this.cuoi && this.cuoi.member_id === r.member_id && Date.now() - this.cuoi.luc < 8000){
      this.cuoi.luc = Date.now();
      return;
    }
    this.cuoi = Object.assign({luc: Date.now()}, r);
    let d;
    const luot = this._luotKhop = (this._luotKhop || 0) + 1;
    /* Đang biết là mất mạng thì dựng khung ngay từ bản giữ trên máy, khỏi
       chờ máy chủ; vòng 20 giây sẽ tự dò khi nào có mạng lại. */
    if (this.matMang) d = await this.khopMatMang(r);
    else try{ d = await voiHan(API.call('fp_hit', {member_id: r.member_id}), 8000); }
    catch(e){
      if (!e.mang) return toast('Nhận ra khách #' + r.member_id + ' nhưng ' + e.message.toLowerCase(), 'bad');
      this.matMang = true; this.veChip();
      d = await this.khopMatMang(r);
    }
    if (!d) return;
    if (luot !== this._luotKhop) return;     /* đã có người quét sau — khung của người đó quan trọng hơn */
    this.cuoi.ten = d.member.name;
    const h = hanCua(d.member);
    this.themGanDay({id: d.member.id, ten: d.member.name, cls: h.cls, dai: h.ngan, again: d.again, no: d.member.debt});
    this.hienKhach(d, r);
  },

  async khopMatMang(r){
    await NgoaiTuyen.batDau();
    const m = NgoaiTuyen.khach(r.member_id);
    if (!m){ toast('Nhận ra khách #' + r.member_id + ' — mất mạng, máy chưa có thông tin khách này', 'bad'); return null; }
    const again = await NgoaiTuyen.ghiTam(r.member_id).catch(() => false);
    this.veChip();
    return {member: m, photo: (await NgoaiTuyen.lay('anh', r.member_id).catch(() => '')) || '', again, ngoaiTuyen: true};
  },

  /* Chương trình quầy (1.7+) thấy vân tay giống từ 2 khách trở lên, so kỹ
     lại vẫn không tách được: không đoán bừa — hiện các khách đó để lễ tân
     nhìn mặt bấm đúng người, hoặc cho khách quét lại. */
  async moHo(r){
    this.cuoi = Object.assign({luc: Date.now(), ten: ''}, r);
    tiengBip(false);
    const ds = (r.ung || []).slice(0, 4);
    await NgoaiTuyen.batDau().catch(() => {});
    const the = await Promise.all(ds.map(async id => {
      let m = NgoaiTuyen.khach(id);
      let anh = (await NgoaiTuyen.lay('anh', id).catch(() => '')) || '';
      /* Máy chưa có bản giữ của khách này: hỏi máy chủ (mất mạng thì thôi). */
      if (!m || !anh) try{
        const g = await voiHan(API.call('member_get', {id}), 3000);
        m = m || g.member; anh = anh || g.photo || '';
      }catch(e){}
      return `<button class="vtchon" data-vt="chon" data-id="${id}">
        ${anh ? `<img src="${esc(anh)}" alt="">` : '<span class="trong">🙂</span>'}
        <b>${esc(m ? m.name : 'Khách #' + id)}</b></button>`;
    }));
    this.hop(`<div class="vtkq khong">
      <div class="vtto">🤔 Vân tay giống ${ds.length} khách</div>
      <div class="dim">Nhìn mặt khách rồi bấm đúng người — hoặc bấm Đóng và cho khách quét lại.</div>
      <div class="vtchonds">${the.join('')}</div>
      <div class="row" style="justify-content:center;margin-top:10px"><button class="btn ghost nho" data-vt="dong">Đóng</button></div>
    </div>`, 30000);
  },

  khongKhop(r){
    this.cuoi = Object.assign({luc: Date.now(), ten: ''}, r);
    this.themGanDay({id: 0, ten: 'Không nhận ra vân tay', cls: 'khong', dai: r.chat && r.chat < 50 ? 'ảnh mờ' : ''});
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
        : d.ngoaiTuyen ? `${conHan ? 'Đã ghi tạm lượt vào' : 'Đã ghi tạm lượt quét (chưa gia hạn)'}`
        : `${conHan ? 'Đã ghi lượt vào' : 'Đã ghi lượt quét (chưa gia hạn)'} · hôm nay ${d.today} lượt`}</div>
      ${d.ngoaiTuyen ? `<div class="vtmatmang">⚠ Mất mạng — hạn tập theo dữ liệu lúc ${ngayGio(NgoaiTuyen.capNhat)}.
        Lượt vào tự gửi lên khi có mạng lại.</div>` : ''}
      <div class="row" style="gap:8px;margin-top:12px;justify-content:center">
        <button class="btn ghost nho" data-vt="dong">Đóng</button>
        <button class="btn ${conHan ? '' : 'pri '}nho" data-vt="hoso" data-id="${m.id}">${conHan ? 'Mở hồ sơ' : 'Mở hồ sơ để gia hạn'}</button>
      </div>
    </div>`, conHan ? 12000 : 30000);
  },

  themGanDay(x){
    this.ganDay.unshift(Object.assign({luc: Math.round(Date.now() / 1000)}, x));
    this.ganDay = this.ganDay.slice(0, 5);
    this.veKhung();
  },

  /* Khung trạng thái ở đầu tab Hội viên / Quầy: đầu đọc đang chờ đặt tay
     (chấm xanh nhấp nháy), đang tìm, hay chương trình chưa chạy — và mấy
     người vừa quét, bấm vào mở lại hồ sơ (lỡ tắt khung to cũng không sao). */
  veKhung(){
    const k = document.getElementById('vtKhung');
    if (!k) return;
    const tt = this.tt;
    let mau = 'bad', den = '', chu;
    if (!tt) chu = 'Chương trình vân tay chưa chạy — mở biểu tượng "May van tay quay" ngoài màn hình máy tính, đợi 10–30 giây';
    else if (!tt.may) chu = 'Không thấy đầu đọc vân tay — kiểm tra dây USB';
    else if (this.dung > 0){ mau = 'warn'; chu = this.dangQuet ? 'Chạm tay lên đầu đọc một cái để mở bảng lấy vân tay'
      : 'Đang lấy vân tay cho khách — làm theo cửa sổ hướng dẫn'; }
    else if (!tt.mau){ mau = 'warn'; chu = 'Đang tải mẫu vân tay…'; }
    else if (this.dangLam === 'tim'){ mau = 'warn'; den = 'nhay'; chu = this.timVong === 3 ? 'Đang tìm trong khách cũ…' : 'Đang tìm trong khách hết hạn 3 tháng gần đây…'; }
    else if (this.dangLam === 'cho'){ mau = 'ok'; den = 'nhay'; chu = 'Sẵn sàng — mời khách đặt tay lên đầu đọc'; }
    else { mau = 'ok'; chu = 'Đang xử lý…'; }
    const html = `<div class="vtdau"><span class="vtden ${den}"></span><b class="grow">${chu}</b>
        ${tt && tt.mau ? `<span class="dim">${tt.mau.toLocaleString('vi-VN')} mẫu</span>` : ''}</div>
      ${this.matMang || NgoaiTuyen.soHang ? `<div class="vtmatmang">${this.matMang ? '⚠ Mất mạng — vẫn quét được, khung khách lấy từ dữ liệu lưu trên máy. ' : ''}${
        NgoaiTuyen.soHang ? `${NgoaiTuyen.soHang} lượt vào đang chờ gửi lên máy chủ.` : ''}</div>` : ''}
      ${this.ganDay.length ? `<div class="vtgan">${this.ganDay.map(x => `<button class="vtdong" data-vtid="${x.id}"${x.id ? '' : ' disabled'}>
          <span class="dim">${gioPhut(x.luc)}</span> <b>${esc(x.ten)}</b>
          ${x.dai ? `<span class="vtto ${x.cls}">${esc(x.dai)}</span>` : ''}${x.no ? ' <span class="badge warn">nợ</span>' : ''}${x.again ? ' <span class="dim">· quét lại</span>' : ''}
        </button>`).join('')}</div>` : ''}`;
    /* Chỉ vẽ lại khi có gì đổi — vẽ lại liên tục thì bấm vào một dòng hay bị hụt. */
    if (k.className !== 'vtkhung ' + mau) k.className = 'vtkhung ' + mau;
    if (k._html !== html){ k.innerHTML = html; k._html = html; }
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
        if (b && b.dataset.vt === 'chon'){
          return this.khop({ok: true, member_id: Number(b.dataset.id), chon: true});
        }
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
    c.className = tt && tt.may ? (this.matMang ? 'warn' : 'ok') : 'bad';
    c.textContent = chu || (!tt ? '🖐 Chưa mở chương trình vân tay'
      : !tt.may ? '🖐 Không thấy đầu đọc — kiểm tra dây USB'
      : `🖐 ${(tt.mau || 0).toLocaleString('vi-VN')} mẫu${this.dung ? ' · đang lấy vân tay' : ''}`
        + (this.matMang ? ' · ⚠ mất mạng' : '') + (NgoaiTuyen.soHang ? ` · ${NgoaiTuyen.soHang} lượt chờ gửi` : ''));
    if (App.tab === 'vanTay' && !chu) App.veVanTay && App.veVanTay();
    this.veKhung();
  },

  /* Lấy vân tay mới cho khách: dừng vòng quét, chờ lượt /quet đang dở xong,
     mở cửa sổ hướng dẫn của SecuGen trên máy quầy (đặt tay vài lần). */
  /* bao(buoc): 'cham' = đầu đọc đang chờ lượt quét cũ (tới 10 giây) — chạm
     tay một cái là xong ngay, khỏi đứng chờ; 'lay' = bảng lấy vân tay đã mở. */
  async lay(mid, ngon, bao){
    if (!this.san()) throw new Error('Chưa thấy chương trình vân tay ở máy này.');
    this.dung++;
    this.veChip();
    try{
      if (this.dangQuet){
        if (bao) bao('cham');
        await this.dangQuet.catch(() => {});
      }
      if (bao) bao('lay');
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
  return Promise.race([p, new Promise((_, loi) => setTimeout(() => {
    const e = new Error('Máy chủ trả lời chậm, mạng có vấn đề'); e.mang = true; loi(e);
  }, ms))]);
}

/* ---------------- chế độ mất mạng ----------------
   Máy quầy giữ sẵn (IndexedDB của trình duyệt, chỉ trên máy này) tên, hạn,
   bảo lưu, nợ, ghi chú và ảnh của mọi khách có vân tay — cập nhật 10 phút
   một lần khi có mạng, ảnh chỉ tải cái mới / đổi. Mất mạng thì khung khách
   vẫn hiện như thường từ bản này, lượt vào xếp hàng chờ, có mạng lại tự
   gửi lên máy chủ đúng giờ quét. Chương trình quầy cũng tự lưu bộ mẫu
   xuống máy (bản 1.5), nên khởi động lại lúc mất mạng vẫn quét được. */
const NgoaiTuyen = {
  kh: new Map(),       /* id → hàng thông tin gọn */
  moc: {},             /* id → mốc giờ ảnh đang giữ */
  capNhat: 0,          /* giờ máy chủ của lần tải gần nhất */
  luc: 0, dangTai: false, dangGui: false,
  soHang: 0,
  vuaQuet: {},         /* id → giờ quét gần nhất lúc mất mạng (không tính lượt hai trong 30 phút) */

  mo(){
    if (!this._mo) this._mo = new Promise((ok, loi) => {
      const r = indexedDB.open('vt-ngoaituyen', 1);
      r.onupgradeneeded = () => {
        const d = r.result;
        d.createObjectStore('kv'); d.createObjectStore('anh'); d.createObjectStore('hang', {autoIncrement: true});
      };
      r.onsuccess = () => ok(r.result);
      r.onerror = () => loi(r.error);
    });
    return this._mo;
  },
  async lam(kho, kieu, viec){
    const d = await this.mo();
    return new Promise((ok, loi) => {
      const t = d.transaction(kho, kieu), s = t.objectStore(kho);
      let kq;
      const r = viec(s);
      if (r) r.onsuccess = () => { kq = r.result; };
      t.oncomplete = () => ok(kq);
      t.onerror = t.onabort = () => loi(t.error);
    });
  },
  lay(kho, k){ return this.lam(kho, 'readonly', s => s.get(k)); },
  dat(kho, k, v){ return this.lam(kho, 'readwrite', s => k === undefined ? s.add(v) : s.put(v, k)); },
  xoa(kho, k){ return this.lam(kho, 'readwrite', s => s.delete(k)); },

  async batDau(){
    if (this._dau) return this._dau;
    this._dau = (async () => {
      const ds = await this.lay('kv', 'ds');
      if (ds){ this.capNhat = Math.max(ds.at || 0, (await this.lay('kv', 'luc')) || 0); this.dau = ds.h || ''; for (const r of ds.rows) this.kh.set(r[0], r); }
      this.moc = (await this.lay('kv', 'moc')) || {};
      this.soHang = await this.lam('hang', 'readonly', s => s.count());
    })().catch(e => console.warn('mất mạng: mở kho', e));
    return this._dau;
  },

  /* Tải lại thông tin + ảnh mới. Gọi thoải mái, tự giãn 10 phút một lần. */
  async napLai(ep){
    await this.batDau();
    if (this.dangTai || (!ep && Date.now() - this.luc < 10 * 60000)) return;
    this.dangTai = true;
    try{
      const d = await voiHan(API.call('fp_offline', {h: this.dau || ''}), 30000);
      this.luc = Date.now();
      if (d.same){                 /* không có gì đổi — chỉ ghi nhận giờ kiểm */
        this.capNhat = d.at;
        await this.dat('kv', 'luc', d.at);
        return;
      }
      await this.dat('kv', 'ds', {rows: d.rows, at: d.at, h: d.h});
      this.kh = new Map(d.rows.map(r => [r[0], r]));
      this.capNhat = d.at; this.dau = d.h;
      /* Ảnh: chỉ xin cái chưa có / vừa đổi; khách đã xoá ảnh thì bỏ ảnh giữ trên máy. */
      const can = d.rows.filter(r => r[9] && this.moc[r[0]] !== r[9]).map(r => r[0]);
      for (const id of Object.keys(this.moc)){
        const r = this.kh.get(Number(id));
        if (!r || !r[9]){ delete this.moc[id]; await this.xoa('anh', Number(id)); }
      }
      for (let i = 0; i < can.length; i += 100){
        const a = await voiHan(API.call('fp_offline', {photos: can.slice(i, i + 100)}), 60000);
        for (const [id, at, anh] of a.photos){ await this.dat('anh', id, anh); this.moc[id] = at; }
        await this.dat('kv', 'moc', this.moc);
        await ngu(300);       /* nhường mạng cho việc khác ở quầy */
      }
      await this.dat('kv', 'moc', this.moc);
    }finally{ this.dangTai = false; }
  },

  /* Khung khách dựng từ bản giữ trên máy. */
  khach(id){
    const r = this.kh.get(id);
    if (!r) return null;
    const [, name, end, pkg, hf, ht, kind, note, debt] = r;
    const nay = homNay();
    return {id, name, end_date: end, package_name: pkg, kind, note, debt, hold_from: hf,
            hold_to: hf && hf <= nay && nay < ht ? ht : '',
            left: end ? Math.round((new Date(end + 'T00:00:00') - new Date(nay + 'T00:00:00')) / 86400000) : null};
  },

  async ghiTam(id){
    const luc = Math.round(Date.now() / 1000);
    const lan = (luc - (this.vuaQuet[id] || 0)) < 1800;
    if (!lan){
      this.vuaQuet[id] = luc;
      await this.dat('hang', undefined, {member_id: id, at: luc});
      this.soHang++;
    }
    return lan;
  },

  /* Có mạng lại: gửi lần lượt các lượt đã ghi tạm, đúng giờ quét. */
  async guiHang(){
    await this.batDau();
    if (this.dangGui || !this.soHang) return;
    this.dangGui = true;
    try{
      const ds = await this.lam('hang', 'readonly', s => s.getAll());
      const khoa = await this.lam('hang', 'readonly', s => s.getAllKeys());
      for (let i = 0; i < ds.length; i++){
        try{ await voiHan(API.call('fp_hit', {member_id: ds[i].member_id, at: ds[i].at}), 12000); }
        catch(e){ if (e.mang) return; console.warn('mất mạng: bỏ lượt', ds[i], e.message); }
        await this.xoa('hang', khoa[i]);
        this.soHang = Math.max(0, this.soHang - 1);
        VanTay.matMang = false;
      }
      if (ds.length) toast(`Đã gửi ${ds.length} lượt vào ghi lúc mất mạng`, 'ok');
    }finally{
      this.dangGui = false;
      this.soHang = await this.lam('hang', 'readonly', s => s.count()).catch(() => this.soHang);
      VanTay.veChip();
    }
  },
};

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
      || ['giaoca', 'renew', 'addon', 'memberEdit'].includes(App.tab) || Object.keys(App.cart || {}).length;   /* đang làm phiếu dở */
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

/* Màn vẽ lại (đổi tab, tìm kiếm…) thì khung trạng thái mới trống — vẽ lại ngay. */
new MutationObserver(() => { const k = document.getElementById('vtKhung'); if (k && !k.firstChild) VanTay.veKhung(); })
  .observe(document.body, {childList: true, subtree: true});
document.addEventListener('click', e => {
  const b = e.target.closest('[data-vtid]');
  if (!b || !Number(b.dataset.vtid)) return;
  VanTay.dongHop();
  App.memId = Number(b.dataset.vtid); App.msSua = 0;
  App.go('member');
});

/* Trình duyệt chỉ cho phát tiếng sau khi người dùng bấm vào trang một lần. */
document.addEventListener('click', () => {
  try{
    if (!VanTay._am) VanTay._am = new (window.AudioContext || window.webkitAudioContext)();
    if (VanTay._am.state === 'suspended') VanTay._am.resume();
  }catch(e){}
}, {capture: true});

/* Tự bật khi vào đúng máy, tự tắt khi đăng xuất. */
setInterval(() => { if (VanTay.duocDung() && !VanTay.chay) VanTay.vong(); else if (!VanTay.duocDung()) VanTay.veChip(); }, 2000);

/* Mất mạng: 20 giây dò một lần — có mạng lại thì gửi các lượt ghi tạm. */
setInterval(async () => {
  if (!VanTay.duocDung()) return;
  if (VanTay.matMang && !NgoaiTuyen.soHang){
    try{ await voiHan(API.call('fp_templates', {check: 1}), 8000); VanTay.matMang = false; VanTay.veChip(); }catch(e){}
    return;
  }
  NgoaiTuyen.guiHang().catch(() => {});
}, 20000);

/* Máy quầy giữ sẵn trang web (sw.js) — khởi động lại máy lúc mất mạng vẫn
   mở được trang để quét. Chỉ máy có đầu đọc mới bật, điện thoại nhân viên không. */
setInterval(() => {
  if (VanTay._sw || !VanTay.duocDung() || !('serviceWorker' in navigator)) return;
  VanTay._sw = true;
  navigator.serviceWorker.register('sw.js').catch(e => console.warn('sw', e));
}, 3000);
