/* Nói chuyện với api/index.php.

   Mọi lệnh đều là POST JSON kèm token trong header. Token cất ở
   localStorage — mất mạng, đóng app, khởi động lại máy vẫn còn, nhân viên
   không phải đăng nhập lại mỗi sáng.                                    */

const API = {
  url: 'api/index.php',
  token: null,
  user: null,
  kioskToken: null,   /* máy đặt ở quầy: không có tài khoản, chỉ có khoá riêng */

  load(){
    try{
      this.token = localStorage.getItem('shifthub.token');
      this.user  = JSON.parse(localStorage.getItem('shifthub.user') || 'null');
    }catch(e){}
    return this.token;
  },

  save(token, user){
    this.token = token; this.user = user;
    try{
      localStorage.setItem('shifthub.token', token);
      localStorage.setItem('shifthub.user', JSON.stringify(user));
    }catch(e){}
  },

  clear(){
    this.token = null; this.user = null;
    try{
      localStorage.removeItem('shifthub.token');
      localStorage.removeItem('shifthub.user');
    }catch(e){}
  },

  isManager(){ return this.user && (this.user.role === 'manager' || this.user.role === 'owner'); },

  /* Tải một file máy chủ trả thẳng (không phải JSON) — bản sao lưu. */
  async taiFile(action, data, tenFile){
    const res = await fetch(this.url, {method: 'POST',
      headers: {'Content-Type': 'application/json', 'Authorization': 'Bearer ' + this.token},
      body: JSON.stringify(Object.assign({action}, data))});
    if (!res.ok || (res.headers.get('Content-Type') || '').includes('json')){
      let j = {}; try{ j = await res.json(); }catch(e){}
      throw new Error(j.error || 'Không tải được (' + res.status + ').');
    }
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement('a');
    a.href = url; a.download = tenFile;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  },

  /* Gọi một lệnh. Ném lỗi kèm câu tiếng Việt của máy chủ để chỗ gọi chỉ
     việc hiện thẳng lên — máy chủ đã viết sẵn câu cho người đọc rồi. */
  async call(action, data = {}){
    /* Khoá máy quầy đi kèm mọi lệnh nó gọi được — chỉ mỗi qr_code. */
    const than = JSON.stringify(Object.assign(
      {action},
      this.kioskToken && !this.token ? {kiosk_token: this.kioskToken} : {},
      data));

    /* Chờ có hạn. Mạng "có mà không chạy" (wifi quán đứt ngoài đường, điện
       thoại vừa đổi wifi sang 4G) thì lệnh treo mãi: nút xám đi, bấm sang
       màn khác cũng không vẽ vì đang xếp hàng sau lệnh treo. Gửi ảnh thì
       cộng thêm thời gian theo độ nặng; vài lệnh vốn lâu thì cho lâu hơn. */
    const han = (/^(backup|pigym|.*import)/.test(action) ? 240 : /^fp_(templates|offline)/.test(action) ? 90 : 25) + than.length / 20000;
    const ngat = typeof AbortController === 'function' ? new AbortController() : null;
    let quaHan = false;
    const hen = setTimeout(() => { quaHan = true; if (ngat) ngat.abort(); }, han * 1000);
    const chamQua = () => {
      const loi = new Error('Mạng chậm quá, máy chủ chưa trả lời. Xem lại đã lưu chưa rồi hãy bấm lần nữa.');
      loi.mang = true; loi.cham = true;
      return loi;
    };

    let res, j;
    try{
      try{
        res = await fetch(this.url, Object.assign({
          method: 'POST',
          headers: Object.assign(
            {'Content-Type': 'application/json'},
            this.token ? {'Authorization': 'Bearer ' + this.token} : {}
          ),
          body: than
        }, ngat ? {signal: ngat.signal} : {}));
      }catch(e){
        if (quaHan) throw chamQua();
        const loi = new Error('Không có mạng. Kiểm tra wifi rồi thử lại.');
        loi.mang = true;      /* máy quầy dựa vào đây để chuyển sang chế độ mất mạng */
        throw loi;
      }

      try{ j = await res.json(); }
      catch(e){
        if (quaHan) throw chamQua();
        const loi = new Error('Máy chủ trả về dữ liệu lạ (' + res.status + ').');
        if (res.status >= 500 || res.status === 0) loi.mang = true;   /* máy chủ sập / nhà mạng chặn: coi như mất mạng */
        throw loi;
      }
    }finally{ clearTimeout(hen); }

    /* Hết phiên thì dọn token và đá về màn hình đăng nhập, chứ không để
       người dùng bấm mãi một nút không phản ứng.

       Chỉ đăng xuất khi máy chủ nói đúng là hết phiên. Trước đây cứ thấy
       401 là đăng xuất, nên gõ nhầm mật khẩu cũ trong màn hình đổi mật
       khẩu là bị đá ra ngoài ngay. */
    if (res.status === 401 && this.token && j.code === 'session_expired'){
      this.clear();
      /* App khai báo bằng const nên KHÔNG nằm trên window — viết window.App
         thì điều kiện luôn sai, hết phiên mà màn hình cứ đứng yên. */
      if (typeof App !== 'undefined') App.render();
    }
    /* Kèm nguyên câu trả lời vào lỗi: vài chỗ cần biết thêm ngoài câu chữ —
       "số này đã có hồ sơ" kèm người trùng, "két vừa đổi" kèm số mới. */
    if (!j.ok){
      const loi = new Error(j.error || 'Có lỗi xảy ra.');
      loi.data = j;
      throw loi;
    }
    return j;
  }
};

/* Lệnh thu tiền / nhập kho: một phiếu chỉ được lưu MỘT lần. `giu` là chỗ cất
   mã của phiếu đang mở. Mạng rớt đúng lúc máy chủ vừa lưu xong thì màn hình
   báo "không có mạng", người ta bấm lại — cùng mã nên máy chủ trả lại kết quả
   lần trước chứ không thu lần nữa. Máy chủ đã trả lời rồi thì bỏ mã, phiếu
   sau dùng mã mới. */
API.callMotLan = async function(action, data, giu){
  if (!giu.rid) giu.rid = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12) + Math.random().toString(36).slice(2, 12);
  try{
    const r = await this.call(action, Object.assign({rid: giu.rid}, data));
    giu.rid = '';
    return r;
  }catch(e){
    if (!e.mang && !(e.data && e.data.code === 'server_error')) giu.rid = '';
    if (e.cham) e.message = 'Mạng chậm quá, máy chủ chưa trả lời. Cứ bấm lại — phiếu này không bị tính hai lần.';
    throw e;
  }
};

/* Lấy toạ độ, chờ tối đa 6 giây. Không lấy được thì thôi, trả về {} —
   vị trí chỉ để ghi nhận, không được phép cản người ta chấm công. */
function getPosition(){
  return new Promise(resolve => {
    if (!navigator.geolocation) return resolve({});
    let done = false;
    const finish = v => { if(!done){ done = true; resolve(v); } };
    setTimeout(() => finish({}), 6000);
    navigator.geolocation.getCurrentPosition(
      p => finish({lat: p.coords.latitude, lng: p.coords.longitude}),
      () => finish({}),
      {enableHighAccuracy: true, timeout: 6000, maximumAge: 30000}
    );
  });
}

/* Lỗi JavaScript trên máy người dùng (trắng trang, bấm không ăn): gửi về máy
   chủ ghi chung nhật ký lỗi, để chủ thấy ở Thêm → Lỗi trên app. Nằm ở file
   nạp ĐẦU TIÊN nên bắt được cả lỗi cú pháp của các file sau. Mỗi lần mở
   trang gửi tối đa 3 lỗi khác nhau; chưa đăng nhập thì thôi. */
(() => {
  const daGui = new Set();
  window.addEventListener('error', e => {
    try{
      const msg = String(e.message || '');
      if (!msg || msg === 'Script error.' || /ResizeObserver/.test(msg)) return;
      const khoa = msg + '|' + (e.filename || '') + '|' + (e.lineno || 0);
      if (daGui.has(khoa) || daGui.size >= 3) return;
      daGui.add(khoa);
      const token = localStorage.getItem('shifthub.token');
      if (!token) return;
      fetch('api/index.php', {method: 'POST', keepalive: true,
        headers: {'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token},
        body: JSON.stringify({action: 'client_error', msg, src: e.filename || '', line: e.lineno || 0})}).catch(() => {});
    }catch(_){}
  });
})();
