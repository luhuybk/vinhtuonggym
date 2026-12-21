/* Luồng app: đang ở màn hình nào, bấm nút thì làm gì.

   Không dùng khung nào cả — app này có bảy màn hình, viết tay còn ngắn
   hơn đi cài thư viện, và mở trên điện thoại cũ vẫn nhanh.            */

/* Người Việt gõ "1.234,5" mà máy chủ trả "1234.5" — phải phân biệt được
   dấu chấm nào là phân cách nghìn, dấu nào là thập phân. Trước đây xoá hết
   dấu chấm nên "2.5" thành 25, và hệ số 2,5 hiện thành tiền gấp mười. */
/* Ngày dạng YYYY-MM-DD theo lịch của MÁY NGƯỜI DÙNG, không phải theo UTC. */
const ngayVN = d => d.getFullYear() + '-'
  + String(d.getMonth() + 1).padStart(2, '0') + '-'
  + String(d.getDate()).padStart(2, '0');

/* Bỏ dấu tiếng Việt để đặt tên file — "Đóng hàng" thành "dong-hang". Tên
   file có dấu thì mỗi máy lưu một kiểu, gửi qua Zalo về là loạn ký tự. */
const khongDau = s => String(s || '')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/đ/g, 'd').replace(/Đ/g, 'D')
  .trim().replace(/\s+/g, '-').replace(/[^A-Za-z0-9\-]/g, '');

const doiSo = v => {
  let t = String(v).trim();
  if (t.includes(',') && t.includes('.')) t = t.replace(/\./g, '');  // 1.234,5
  t = t.replace(',', '.').replace(/[^\d.-]/g, '');
  const n = Number(t);
  return isFinite(n) ? n : 0;
};

const App = {
  tab: 'home',
  week: null,      /* tuần đang xem, dùng chung cho Ca rảnh và Xếp ca */
  day: null,       /* ngày đang mở trong màn hình Xếp ca */
  data: {},
  busy: false,

  async start(){
    API.load();

    /* Máy đặt ở quầy: mở đường dẫn có ?kiosk=... một lần, khoá được cất lại
       và địa chỉ được rửa sạch ngay — để khoá không nằm phơi trên thanh địa
       chỉ cho khách nhìn thấy, và mở lại app lần sau vẫn vào thẳng màn hình
       mã mà không cần đăng nhập. */
    const q = new URLSearchParams(location.search);
    if (q.get('kiosk')){
      try{ localStorage.setItem('shifthub.kiosk', q.get('kiosk')); }catch(e){}
      history.replaceState(null, '', location.pathname);
    }
    try{ API.kioskToken = localStorage.getItem('shifthub.kiosk'); }catch(e){}

    document.addEventListener('click', e => this.onClick(e));
    document.addEventListener('submit', e => this.onSubmit(e));
    /* App đang mở sẵn mà bấm link "…#sotay-4" (từ Zalo) thì trang không tải
       lại — phải tự nghe đổi địa chỉ mới nhảy tới đúng điều. */
    window.addEventListener('hashchange', () => {
      if (API.token && /^#sotay/.test(location.hash) && this.tabVao() === 'soTay') this.go('soTay');
    });

    /* Máy quầy không có tài khoản, chỉ có khoá — vào thẳng màn hình mã. */
    if (API.kioskToken && !API.token){
      this.tab = 'kiosk';
      document.getElementById('tabs').hidden = true;
      document.getElementById('view').innerHTML = Views.kiosk(true);
      this.startKiosk();
      return;
    }

    /* Chủ mở app là để xem quán hôm nay ra sao; nhân viên mở là để chấm
       công. Mỗi người vào thẳng đúng màn mình cần. */
    this.tab = this.tabVao();
    await this.render();
  },

  /* Link "…/#sotay-A3" (chủ chép gửi nhân viên) mở thẳng Sổ tay ở điều A3.
     Link kiểu cũ "#sotay-4" (số nội bộ) vẫn mở được. Chưa đăng nhập thì giữ
     nguyên dấu # để đăng nhập xong vẫn tới đúng chỗ. */
  tabVao(){
    const m = /^#sotay(?:-([A-Za-z]{1,2}\d{1,3}|\d+))?$/.exec(location.hash || '');
    if (!m || !API.token) return this.tabDau();
    this.stDen = m[1] ? (/^\d+$/.test(m[1]) ? Number(m[1]) : m[1].toUpperCase()) : null;
    this.stNhom = ''; this.stXep = false;
    history.replaceState(null, '', location.pathname);
    return 'soTay';
  },

  tabDau(){ return API.isManager() ? 'today' : API.user && API.user.role === 'counter' ? 'pos' : 'home'; },

  /* Quên hết những gì người trước đang xem. Máy ở quầy dùng chung: chủ xem
     bảng công của Ngọc rồi đăng xuất, lễ tân đăng nhập vào là app vẫn nhớ
     "đang xem Ngọc" — bấm tab Công là bị máy chủ từ chối, còn giỏ hàng và
     ô tìm kiếm thì vẫn là của người trước. */
  donTrangThai(){
    this.data = {};
    this.emp = null; this.payBp = undefined; this.boPhan = null; this.availBp = undefined;
    this.week = null; this.day = null;
    this.cart = {}; this.gc = null; this.gcRes = null; this.memQ = ''; this.memLuuY = '';
  },

  /* ---------------- vẽ ---------------- */

  /* Các lượt vẽ nối đuôi nhau chứ không chồng lên nhau.

     Mỗi lượt vẽ đều phải chờ máy chủ. Bấm nhanh hai mục liền nhau mà để
     chạy song song thì lượt nào hỏi lâu hơn sẽ ghi đè lên lượt mới hơn —
     màn hình hiện một đằng, App.tab ghi một nẻo, và bấm tiếp thì trúng
     nút của màn hình cũ. Xếp hàng thì lượt cuối luôn thắng. */
  render(){
    this._hang = (this._hang || Promise.resolve())
      .then(() => this._render())
      .catch(() => {});
    return this._hang;
  },

  async _render(){
    const view = document.getElementById('view');
    const tabs = document.getElementById('tabs');

    if (!API.token){
      tabs.hidden = true;
      view.innerHTML = Views.login();
      return;
    }

    /* Rời màn hình quầy thì dọn timer, dù rời bằng đường nào — bấm nút Đóng,
       bấm thanh tab, hay bị đá về vì hết phiên. Trước đây chỉ nút Đóng mới
       dọn, nên chuyển tab xong là còn một vòng lặp hỏi máy chủ chạy ngầm mãi. */
    if (this.tab !== 'kiosk') this.stopKiosk();

    tabs.hidden = (this.tab === 'kiosk' || this.tab === 'punch');
    this.drawTabs();

    try{
      switch(this.tab){
        case 'home': {
          const [st, f] = await Promise.all([API.call('my_status'), API.call('gym_flow').catch(() => null)]);
          this.data.status = st;
          this.data.flow = f;
          /* Chọn sẵn bên trực gần nhất. Người chỉ làm một bên thì danh sách
             rỗng và cả chuyện này không hiện ra. */
          if (this.boPhan == null) this.boPhan = st.last_department_id;
          if (this.boPhan != null &&
              !(st.departments || []).some(d => d.id === this.boPhan)) this.boPhan = null;
          view.innerHTML = Views.home(st, this.boPhan, f);
          this.theoDoiHome(st, f);
          /* Sổ tay có điều mới / câu hỏi của mình vừa được trả lời. */
          if (st.sotay && (st.sotay.moi || st.sotay.tra_loi)){
            const w = view.querySelector('.wrap');
            if (w) w.insertAdjacentHTML('afterbegin', `<button class="card luongmoi" data-act="tab" data-id="soTay">
              📖 <b>${st.sotay.tra_loi ? 'Câu hỏi của bạn đã được trả lời' : `Sổ tay có ${st.sotay.moi} điều mới`}</b><span class="dim">Bấm để xem ›</span></button>`);
          }
          /* Có bảng lương mới chưa xem: báo ngay ở màn đầu, khỏi phải nhớ vào Thêm. */
          API.call('my_payslips').then(r => {
            const m = (r.rows || []).find(x => !x.seen);
            const w = view.querySelector('.wrap');
            if (m && w && this.tab === 'home' && !w.querySelector('.luongmoi'))
              w.insertAdjacentHTML('afterbegin', `<button class="card luongmoi" data-act="luongThang" data-id="${m.month}">
                💰 <b>Có bảng lương tháng ${Number(m.month.slice(5))}</b><span class="dim">Bấm để xem ›</span></button>`);
          }).catch(() => {});
          break;
        }
        case 'punch': {
          const st = this.data.status || {};
          view.innerHTML = Views.punch(st.in_shift, st.punch_mode);
          /* Chế độ định vị thì không có gì để gõ — đo vị trí và gửi luôn. */
          if (st.punch_mode === 'gps') this.doPunchGps();
          else this.wireCode();
          break;
        }
        case 'settings':
          this.data.settings = (await API.call('settings_get')).settings;
          view.innerHTML = Views.settings(this.data.settings);
          this.wireSettings();
          break;
        case 'avail': {
          const a = this.data.avail = await API.call('availability_get',
                                           this.week ? {week: this.week} : {});
          this.week = a.week;
          /* Bên đang xem phải là bên người này thật sự làm được — danh sách
             đổi khi quản lý sửa bộ phận, mà biến này thì còn nhớ bên cũ. */
          const ds = a.departments || [];
          if (ds.length && !ds.some(p => p.id === this.availBp))
            this.availBp = ds[0].id;
          view.innerHTML = Views.availability(a, this.availBp);
          break;
        }
        case 'schedule':
          this.data.sched = await API.call('schedule', this.week ? {week: this.week} : {});
          this.week = this.data.sched.week;
          /* Ai đã gửi đăng ký — hỏi riêng để phần lưới không phải gánh thêm,
             và nếu lệnh này hỏng thì lưới vẫn xem được bình thường. */
          try{
            this.data.sched.submits =
              (await API.call('availability_status', {week: this.week})).rows;
          }catch(e){ this.data.sched.submits = null; }
          /* Mặc định mở đúng ngày đang xem; lần đầu thì mở ngày đầu tuần. */
          if (!this.data.sched.days.some(d => d.date === this.day))
            this.day = this.data.sched.days[0].date;
          view.innerHTML = Views.schedule(this.data.sched, this.day);
          break;
        case 'more':
          view.innerHTML = Views.more();
          break;
        case 'soTay': {
          this.data.soTay = await API.call('handbook_list', {mark: 1});
          /* Tới từ link / câu trả lời: mã A3 hoặc số nội bộ → điều cần mở. */
          if (this.stDen != null){
            const r = this.data.soTay.rows.find(x => typeof this.stDen === 'number' ? x.no === this.stDen : x.code === this.stDen);
            this.stMo = r ? r.id : null; this.stDen = null;
            if (!r) toast('Không thấy điều đó trong sổ tay — có thể đã đổi mã. Tìm theo tên ở ô tìm nhé.', 'warn');
          }
          view.innerHTML = Views.soTay(this.data.soTay, this.stMo, this.stNhom, this.stXep);
          this.wireSoTay();
          break;
        }
        case 'soTayEdit': {
          if (!API.isManager()){ this.tab = 'soTay'; return this._render(); }
          if (!this.data.soTay) this.data.soTay = await API.call('handbook_list');
          view.innerHTML = Views.soTayEdit(this.stSua || {}, this.data.soTay);
          { const m = document.getElementById('stMuc'), o = document.getElementById('stMucMoi');
            m.addEventListener('change', () => { o.hidden = m.value !== 'new'; if (!o.hidden) o.focus(); }); }
          break;
        }
        case 'luongToi': {
          const ds = (await API.call('my_payslips')).rows;
          if (!ds.some(r => r.month === this.luongThang)) this.luongThang = ds.length ? ds[0].month : null;
          this.data.luong = this.luongThang ? await API.call('my_payslip', {month: this.luongThang}) : null;
          view.innerHTML = Views.luongToi(ds, this.luongThang, this.data.luong);
          break;
        }
        case 'doiMatKhau':
          view.innerHTML = Views.doiMatKhau();
          break;
        case 'me': {
          /* Quản lý thấy dải tên để nhảy giữa các nhân viên; nhân viên
             thường chỉ thấy bảng của mình, không có dải nào cả. */
          let ds = null;
          if (API.isManager()){
            if (!this.data.emps) this.data.emps = (await API.call('employees')).rows.filter(e => e.active && e.role !== 'counter');
            ds = this.data.emps.filter(e => e.active && e.role !== 'counter');
          }
          this.data.sheet1 = await API.call('employee_timesheet', {
            employee_id: this.emp || undefined,
            month: this.data.month || undefined
          });
          this.emp = this.data.sheet1.employee.id;
          view.innerHTML = Views.employeeSheet(this.data.sheet1, ds);
          this.wireMonth();
          this.wireRate();
          break;
        }
        case 'attEdit': {
          /* Dựng từ bảng công đang mở sẵn, không hỏi máy chủ lần nữa —
             mọi thứ cần thiết đã nằm trong sheet1 rồi. */
          const sh = this.data.sheet1;
          const r  = sh && sh.rows.find(x => x.day === this.editDay);
          if (!r){ this.tab = 'me'; return this.render(); }
          view.innerHTML = Views.attEdit({
            employee: sh.employee, date: r.date, rows: r.list || [],
            /* Bỏ dòng "Chưa ghi bộ phận" (id 0) — nó là tình trạng cần sửa,
               không phải một bên để chọn. */
            departments: (sh.departments || []).filter(b => b.id > 0)
          });
          break;
        }
        case 'today': {
          /* Phần doanh thu hỏi riêng: hỏng thì màn chấm công vẫn hiện. */
          const [t, g] = await Promise.all([
            API.call('today'), API.call('gym_today').catch(() => null)]);
          view.innerHTML = Views.today(t, g);
          break;
        }
        case 'timesheet':
          this.data.sheet = await API.call('timesheet', this.data.month ? {month:this.data.month} : {});
          view.innerHTML = Views.timesheet(this.data.sheet);
          this.wireMonth();
          break;
        case 'staff':
          this.data.emps  = (await API.call('employees')).rows;
          this.data.depts = (await API.call('departments')).rows;
          view.innerHTML = Views.staff(this.data.emps, this.data.depts);
          break;
        case 'staffEdit': {
          if (!this.data.depts) this.data.depts = (await API.call('departments')).rows;
          const e = this.editing || {departments: [], active: 1};
          view.innerHTML = Views.staffEdit(e, this.data.depts);
          this.wireChips();
          if (e.id) this.taiMay(e);
          break;
        }
        case 'payroll': {
          if (!this.data.emps) this.data.emps = (await API.call('employees')).rows;
          const ds = this.data.emps.filter(e => e.active && e.role !== 'counter');
          if (!this.emp && ds.length) this.emp = ds[0].id;
          /* Vào Bảng lương là thấy bảng tổng cả nhóm trước; bấm một người
             mới mở bảng chi tiết của người đó. */
          if (this.payAll === undefined) this.payAll = true;
          if (this.payAll){
            this.data.paySum = await API.call('payroll_summary', {month: this.data.month || undefined});
            view.innerHTML = Views.payrollAll(this.data.paySum, ds);
            this.wireMonth();
            break;
          }
          this.data.pay = await API.call('payroll_get', {
            employee_id: this.emp,
            month: this.data.month || undefined,
            department_id: this.payBp !== undefined ? this.payBp : undefined
          });
          /* Máy chủ trả về bảng nó thật sự mở — có thể khác bảng mình xin,
             ví dụ đổi sang người khác thì bên cũ không còn nữa. */
          this.payBp = this.data.pay.department_id;
          this.data.pay.status = (await API.call('payroll_status', {month: this.data.pay.month}).catch(() => ({}))).status || {};
          view.innerHTML = Views.payroll(this.data.pay, ds);
          this.wireMonth();
          this.wirePayroll(); this.wireLevel();
          break;
        }
        case 'ngoaiLuong':
          await this.renderNgoaiLuong(view);
          break;
        case 'baoHanh': case 'baoHanhXem': case 'baoHanhEdit':
          await this.renderBaoHanh(view);
          break;
        case 'kiosk':
          view.innerHTML = Views.kiosk();
          this.startKiosk();
          break;
        /* Hội viên, quầy, chốt ca... nằm ở gym.js. */
        default:
          await this.renderGym(view);
      }
    }catch(e){
      if (API.token) view.innerHTML =
        `<div class="wrap"><div class="card"><b>Không tải được</b>
         <p class="muted">${e.message}</p>
         <button class="btn" data-act="reload">Thử lại</button></div></div>`;
    }
  },

  /* Năm tab là trần trên điện thoại — quá đó thì chữ vỡ dòng và bấm hay
     trượt. Những mục ít mở (bảng công, cài đặt) gom vào "Thêm". */
  drawTabs(){
    /* Hội viên và Quầy là hai thứ lễ tân bấm cả trăm lần một ngày — khách
       vào hỏi còn hạn không, khách mua chai nước — nên luôn nằm ở thanh
       dưới, với cả chủ lẫn nhân viên.

       Chủ/quản lý: Hôm nay thay cho Chấm công (chấm công của họ nằm trong
       Thêm). Nhân viên: Công của tôi ở thanh dưới, Ca rảnh vào Thêm — một
       tuần mới mở một lần. */
    /* Máy tính ở quầy: chỉ quầy và hội viên — không chấm công, không có công. */
    const items = API.user && API.user.role === 'counter'
      ? [{id:'pos',      icon:'🧾', label:'Quầy'},
         {id:'members',  icon:'🏋', label:'Hội viên'},
         {id:'kiosk',    icon:'🔢', label:'Mã chấm công'}]
      : API.isManager()
      ? [{id:'today',    icon:'👥', label:'Hôm nay'},
         {id:'members',  icon:'🏋', label:'Hội viên'},
         {id:'pos',      icon:'🧾', label:'Quầy'},
         {id:'schedule', icon:'📅', label:'Xếp ca'}]
      /* Nhân viên: điện thoại chỉ để chấm công, lịch trực và xem công.
         Hội viên và quầy làm trên máy tính ở quầy. */
      : [{id:'home',     icon:'⏱', label:'Chấm công'},
         {id:'avail',    icon:'🗓', label:'Lịch trực'},
         {id:'me',       icon:'📋', label:'Công'}];
    items.push({id:'more', icon:'⋯', label:'Thêm'});

    /* Màn con phải làm sáng tab cha của nó, không thì người dùng nhìn xuống
       thấy không tab nào sáng, tưởng app hỏng. Màn nào không có trong bảng
       này và không phải tab thì thuộc "Thêm". */
    const cha = {member:'members', memberEdit:'members', renew:'members', addon:'members',
                 memImport:'members', giaoca:'pos', gcDone:'pos', luongToi:'more',
                 attEdit: API.isManager() ? 'more' : 'me'};
    const sang = items.some(i => i.id === this.tab) ? this.tab : (cha[this.tab] || 'more');

    document.getElementById('tabs').innerHTML = items.map(i => {
      const on = i.id === sang;
      return `<button data-act="tab" data-id="${i.id}" class="${on?'on':''}">
         <span>${i.icon}</span>${i.label}</button>`;
    }).join('');
  },

  /* Sang màn khác thì về đầu trang. Không làm vậy thì bấm "Gia hạn" ở cuối
     một hồ sơ dài là mở ra màn mới mà đứng giữa chừng, không thấy tiêu đề. */
  go(tab){
    if (this.tatCam) this.tatCam();      /* rời màn chụp thẻ thì tắt camera */
    const doi = tab !== this.tab;
    this.tab = tab;
    return this.render().then(() => { if (doi) window.scrollTo(0, 0); });
  },

  /* ---------------- sự kiện ---------------- */

  onClick(e){
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const act = el.dataset.act;
    if (this.gymClick(el, act)) return;

    if (act === 'tab')    return this.go(el.dataset.id);
    if (act === 'reload') return this.render();
    if (act === 'kiosk')  return this.go('kiosk');
    if (act === 'punch')  return this.go('punch');
    if (act === 'back'){
      this.stopKiosk();
      return this.go(this.tabDau());
    }
    if (act === 'csv')          return this.downloadCsv();
    if (act === 'avail')        return this.toggleAvail(el);
    if (act === 'day'){
      this.day = el.dataset.date;
      return this.render();
    }
    if (act === 'week'){
      /* Dời mốc tuần rồi vẽ lại. Cả hai màn hình dùng chung biến this.week
         nên chuyển qua lại giữa "Ca rảnh" và "Xếp ca" vẫn ở đúng tuần đó.

         KHÔNG dùng toISOString() ở đây: nó đổi sang giờ UTC, mà nửa đêm giờ
         Việt Nam là 17h HÔM TRƯỚC theo UTC. Thứ Hai bị lùi thành Chủ nhật,
         máy chủ quy Chủ nhật về đầu tuần trước đó — nên bấm ‹ thì nhảy lùi
         hai tuần, còn bấm › thì đứng yên: lùi được mà không quay lại được. */
      const d = new Date(this.week + 'T00:00:00');
      d.setDate(d.getDate() + Number(el.dataset.d));
      this.week = ngayVN(d);
      this.day  = null;
      return this.render();
    }
    if (act === 'delEmp') return this.delEmp(el);
    if (act === 'editEmp'){
      const id = Number(el.dataset.id);
      this.editing = id ? this.data.emps.find(e => e.id === id) : null;
      return this.go('staffEdit');
    }
    if (act === 'submitAvail') return this.submitAvail();
    if (act === 'payAdd')      return this.payAdd(el.dataset.source);
    if (act === 'payCopy')     return this.payCopy();
    if (act === 'sharePay')    return this.sharePay();
    if (act === 'payPublish')  return this.payPublish(el, false);
    if (act === 'payPublishAll') return this.payPublish(el, true);
    if (act === 'payUnpublish') return this.payUnpublish(el);
    if (act === 'luongThang'){ this.luongThang = el.dataset.id; return this.go('luongToi'); }
    if (act === 'luongAnh')    return this.luongAnh(Number(el.dataset.id));
    if (act === 'payDel')      return this.payDel(el);
    if (act === 'payLabel' || act === 'payQty' || act === 'payRate')
      return this.payEdit(el, act);
    if (act === 'csvPay')      return this.downloadPayCsv();
    if (act && act.startsWith('st') && act.length > 2 && act[2] === act[2].toUpperCase() && this.soTayAct(act, el) !== false) return;
    if (act && act.startsWith('nl') && act.length > 2 && act[2] === act[2].toUpperCase() && this.nlAct && this.nlAct(act, el) !== false) return;
    if (act && act.startsWith('bh') && act.length > 2 && act[2] === act[2].toUpperCase() && this.bhAct && this.bhAct(act, el) !== false) return;
    if (act === 'payAll'){ this.payAll = true; return this.render(); }
    if (act === 'paySumPublish') return this.paySumPublish(el);
    if (act === 'csvPaySum')     return this.downloadPaySumCsv();
    if (act === 'forgotClaim')   return this.forgotClaim(el);
    if (act === 'forgotApprove') return this.forgotApprove(el);
    if (act === 'loiClear')      return this.loiClear(el);
    if (act === 'pickEmp'){
      this.payAll = false;
      this.emp = Number(el.dataset.id);
      /* Người mới có các bên khác — quên bảng đang mở đi, để máy chủ chọn
         bảng đầu tiên của họ. Giữ lại thì mở ra một bảng trống của bên mà
         người này không làm. */
      this.payBp = undefined;
      return this.render();
    }
    /* Bấm một người trong bảng công cả quán → mở đúng bảng theo ngày của
       người đó, y như mục "Công của tôi". */
    if (act === 'empSheet'){
      this.emp = Number(el.dataset.id);
      return this.go('me');
    }
    /* Từ "Hôm nay" nhảy thẳng vào màn sửa: phải nạp bảng công tháng đó
       trước, vì màn sửa dựng từ bảng ấy. Các lượt vẽ đã xếp hàng nên gọi
       liền hai cái là an toàn. */
    if (act === 'empDay'){
      this.emp        = Number(el.dataset.emp);
      this.data.month = el.dataset.date.slice(0, 7);
      this.editDay    = Number(el.dataset.date.slice(8));
      this.tab = 'me';
      return this.render().then(() => this.go('attEdit'));
    }
    if (act === 'attDay'){
      this.editDay = Number(el.dataset.day);
      return this.go('attEdit');
    }
    if (act === 'payBp'){
      this.payBp = Number(el.dataset.id);
      return this.render();
    }
    if (act === 'availBp'){
      this.availBp = Number(el.dataset.id);
      return this.luuNhapAvail().then(() => this.render());
    }
    if (act === 'pickBp'){
      this.boPhan = Number(el.dataset.id);
      return this.render();
    }
    if (act === 'attSave') return this.attSave(el);
    if (act === 'attDel')  return this.attDel(el);
    if (act === 'csvEmp') return this.downloadEmpCsv();
    if (act === 'assign' || act === 'unassign') return this.doAssign(el, act === 'unassign');
    if (act === 'auto')      return this.doAuto();
    if (act === 'autoLai')   return this.doAuto(el);
    if (act === 'empChinhThuc') return this.chinhThuc(el);
    if (act === 'ccDoi')     return this.ccDoi(el);
    if (act === 'levelSave') return this.levelSave(el);
    if (act === 'xoaTuan')   return this.xoaTuan(el);
    if (act === 'sbMo'){
      this.sbMo = this.sbMo || {};
      this.sbMo[el.dataset.id] = !this.sbMo[el.dataset.id];
      const ct = el.nextElementSibling;
      if (ct) ct.hidden = !this.sbMo[el.dataset.id];
      const m = el.querySelector('.sbmui'); if (m) m.textContent = this.sbMo[el.dataset.id] ? '▾' : '▸';
      return;
    }
    if (act === 'limSave')   return this.luuGioiHan(el);
    if (act === 'publish')   return this.doPublish(true);
    if (act === 'unpublish') return this.doPublish(false);
    if (act === 'getShopPos')   return this.getShopPos();
    if (act === 'saveSettings') return this.saveSettings();
    if (act === 'kioskLink')    return this.kioskLink();
    if (act === 'retryGps'){
      el.hidden = true;
      return this.doPunchGps();
    }
    if (act === 'quayMa') return this.taoMaQuay(el);
    if (act === 'mayDa')  return this.daMay(el);
    if (act === 'logout'){
      /* Máy quầy không đăng xuất kiểu này — phải qua form có mật khẩu quản lý. */
      if (API.user && API.user.role === 'counter') return toast('Đăng xuất máy quầy cần chủ / quản lý (Thêm → Đăng xuất máy quầy)', 'warn');
      API.call('logout').catch(()=>{});
      API.clear();
      this.donTrangThai();
      this.tab = 'home';
      return this.render();
    }
  },

  async onSubmit(e){
    if (this.gymSubmit(e)) return;
    if (e.target.getAttribute('id') === 'empForm'){
      e.preventDefault();
      return this.saveEmp(e.target);
    }
    if (e.target.getAttribute('id') === 'pwForm'){
      e.preventDefault();
      return this.doiMatKhau(e.target);
    }
    if (e.target.getAttribute('id') === 'quayMaForm'){
      e.preventDefault();
      return this.vaoBangMa(e.target);
    }
    if (e.target.getAttribute('id') === 'quayOutForm'){
      e.preventDefault();
      return this.dangXuatQuay(e.target);
    }
    if (e.target.getAttribute('id') !== 'loginForm') return;
    e.preventDefault();
    if (this.busy) return;

    const f = new FormData(e.target);
    const btn = e.target.querySelector('button[type=submit]');
    this.busy = true; btn.disabled = true; btn.textContent = 'Đang vào…';

    try{
      const r = await API.call('login', {
        phone:    String(f.get('phone')).replace(/\D/g,''),
        password: String(f.get('password')).trim()
      });
      API.save(r.token, r.user);
      this.donTrangThai();
      this.tab = this.tabVao();
      await this.render();
    }catch(err){
      toast(err.message, 'bad');
      btn.disabled = false; btn.textContent = 'Đăng nhập';
    }finally{
      this.busy = false;
    }
  },

  /* ---------------- nhập mã & chấm công ---------------- */

  wireCode(){
    const box = document.getElementById('code');
    const btn = document.getElementById('submitCode');
    if (!box) return;

    box.addEventListener('input', () => {
      /* Chỉ giữ chữ số: người ta hay gõ nhầm dấu cách giữa các số. */
      box.value = box.value.replace(/\D/g,'').slice(0,6);
      btn.disabled = box.value.length !== 6;
      /* Đủ 6 số thì gửi luôn. Một thao tác thừa lúc đứng ngoài cửa cũng
         là thừa. */
      if (box.value.length === 6) this.doPunch();
    });
    btn.addEventListener('click', () => this.doPunch());
    setTimeout(() => box.focus(), 60);
  },

  /* Chấm công bằng định vị: không gõ gì cả. Đo xong là gửi.

     Khi máy chủ từ chối vì đứng xa quán, câu trả lời đã kèm sẵn số mét —
     hiện thẳng lên để nhân viên biết mình còn cách bao xa, chứ nói suông
     "không chấm được" thì họ đứng đó đoán mãi. */
  /* Bộ phận chỉ gửi lúc VÀO ca. Lúc ra ca thì ca đã ghi sẵn bên nào rồi,
     hỏi lại chỉ tạo thêm một chỗ để ghi lệch với lúc vào. */
  kemBoPhan(inShift){
    return (!inShift && this.boPhan) ? {department_id: this.boPhan} : {};
  },

  async doPunchGps(){
    if (this.busy) return;
    this.busy = true;

    const msg = document.getElementById('gpsMsg');
    const sub = document.getElementById('gpsSub');
    const btn = document.getElementById('retryGps');
    const inShift = this.data.status && this.data.status.in_shift;

    try{
      const pos = await getPosition();
      if (!msg || !document.getElementById('gpsBox')) return;   // đã rời màn hình

      /* Chế độ thử quy trình: máy chủ không cần vị trí, đừng chặn ở đây. */
      const thu = this.data.flow && this.data.flow.test_until > Date.now() / 1000;
      if (pos.lat === undefined && !thu){
        msg.textContent = 'Không lấy được vị trí';
        sub.innerHTML = 'Vào Cài đặt của trình duyệt bật quyền Vị trí cho trang này, '
                      + 'rồi bấm Thử lại.<br>Nếu vẫn không được, nhắn quản lý chấm giúp.';
        btn.hidden = false;
        return;
      }

      msg.textContent = 'Đang gửi…';
      sub.textContent = '';
      const r = await API.call(inShift ? 'clock_out' : 'clock_in',
                               Object.assign({method:'gps'}, pos, this.kemBoPhan(inShift)));
      toast(inShift ? `Đã ra ca lúc ${r.time} · ${r.hours} giờ`
                    : `Đã vào ca lúc ${r.time}`, 'ok');
      this.sauChamCong(inShift);
    }catch(e){
      if (!document.getElementById('gpsBox')) return;
      msg.textContent = 'Chưa chấm công được';
      sub.textContent = e.message;
      btn.hidden = false;
    }finally{
      this.busy = false;
    }
  },

  async doPunch(){
    if (this.busy) return;
    const box = document.getElementById('code');
    const btn = document.getElementById('submitCode');
    if (!box || box.value.length !== 6) return;

    this.busy = true;
    btn.disabled = true; btn.textContent = 'Đang gửi…';

    const inShift = this.data.status && this.data.status.in_shift;
    try{
      const pos = await getPosition();
      const r = await API.call(inShift ? 'clock_out' : 'clock_in',
                               Object.assign({code: box.value, method:'code'}, pos,
                                             this.kemBoPhan(inShift)));
      toast(inShift
        ? `Đã ra ca lúc ${r.time} · ${r.hours} giờ`
        : `Đã vào ca lúc ${r.time}`, 'ok');
      this.sauChamCong(inShift);
    }catch(e){
      toast(e.message, 'bad');
      box.value = ''; box.focus();
      btn.textContent = 'Xác nhận';
    }finally{
      this.busy = false;
    }
  },

  /* ---------------- màn hình mã ở quầy ---------------- */

  /* Hỏi máy chủ mã mới mỗi khi cửa sổ hiện tại hết hạn, và chạy thanh
     đếm ngược bằng đồng hồ máy này cho mượt. Không tự tính mã ở đây —
     bí mật sinh mã phải nằm nguyên trên máy chủ, đưa xuống trình duyệt
     là ai mở F12 cũng chép được về nhà. */
  async startKiosk(){
    this.stopKiosk();

    /* Máy quầy hay bị khoá màn hình hoặc lùi xuống nền, lúc đó trình duyệt
       bóp nghẹt setInterval/setTimeout — đồng hồ trong trang chạy chậm hơn
       đồng hồ thật, và mã hiển thị thành mã đã hết hạn mà không ai biết.
       Nên mỗi lần màn hình sáng lại là hỏi máy chủ mã mới ngay. */
    this._wake = () => { if (!document.hidden && this.tab === 'kiosk') tick(); };
    document.addEventListener('visibilitychange', this._wake);

    const tick = async () => {
      /* Dọn vòng đếm cũ trước đã: tick() còn được gọi lại khi màn hình
         sáng lên, không dọn thì hai vòng cùng chạy, thanh giật lùi giật tới. */
      clearTimeout(this._next); clearInterval(this._bar);
      try{
        const r = await API.call('qr_code');
        const codeEl = document.getElementById('kioskCode');
        const barEl  = document.getElementById('kioskBar');
        if (!codeEl) return this.stopKiosk();

        codeEl.textContent = r.code.slice(0,3) + ' ' + r.code.slice(3);

        let left = r.expires_in;
        barEl.style.transition = 'none';
        barEl.style.width = (left / r.period * 100) + '%';

        this._bar = setInterval(() => {
          left--;
          if (!document.getElementById('kioskBar')) return this.stopKiosk();
          barEl.style.transition = 'width .95s linear';
          barEl.style.width = Math.max(0, left / r.period * 100) + '%';
        }, 1000);

        this._next = setTimeout(() => { clearInterval(this._bar); tick(); }, r.expires_in * 1000);
      }catch(e){
        toast(e.message, 'bad');
      }
    };
    tick();
  },

  stopKiosk(){
    clearTimeout(this._next); clearInterval(this._bar);
    this._next = this._bar = null;
    if (this._wake){
      document.removeEventListener('visibilitychange', this._wake);
      this._wake = null;
    }
  },

  /* ---------------- đăng ký ca rảnh ---------------- */

  /* Tick tới đâu ghi tới đó. Đổi màu nút ngay rồi mới gửi lên — chờ mạng
     xong mới nhúc nhích thì bấm bảy ngày liền cảm giác như máy bị đơ.
     Gửi hỏng thì trả lại màu cũ và nói vì sao. */
  async toggleAvail(el){
    const key = el.dataset.key;
    const set = new Set(this.data.avail.chosen);
    set.has(key) ? set.delete(key) : set.add(key);
    this.data.avail.chosen = [...set];
    el.classList.toggle('on', set.has(key));

    /* Đếm lại ngay, và nếu tuần này đã gửi rồi thì nói rõ là bản đang sửa
       chưa tới tay quản lý — nếu không họ tick thêm rồi bỏ đi, đinh ninh
       là quản lý đã thấy. */
    const dem = document.getElementById('soBuoi');
    if (dem) dem.textContent = demBuoi([...set]) + ' buổi đã chọn';

    /* Cập nhật luôn con số trên nút chuyển bên. Không làm thì bấm chọn xong
       nhìn lên vẫn thấy số cũ, tưởng chưa ăn. */
    const nutBen = document.querySelector(`[data-act="availBp"][data-bp="${key.split('|')[2]}"]`);
    if (nutBen){
      const n = [...set].filter(k => k.endsWith('|' + key.split('|')[2])).length;
      let i = nutBen.querySelector('i');
      if (n && !i){ i = document.createElement('i'); nutBen.appendChild(i); }
      if (i) i.textContent = n || '';
      nutBen.classList.toggle('dem', !!n);
      if (!n && i) i.remove();
    }
    if (this.data.avail.submitted_at){
      const tt = document.getElementById('tinhTrang');
      const btn = document.getElementById('btnXacNhan');
      const hop = document.getElementById('xacnhan');
      if (tt){ tt.textContent = 'Đã sửa — bấm Gửi lại để quản lý thấy'; tt.style.color = 'var(--warn)'; }
      if (btn) btn.textContent = 'Gửi lại';
      if (hop) hop.classList.add('doi');
    }

    this._availCho = true;
    clearTimeout(this._availTimer);
    this._availTimer = setTimeout(() => this.luuNhapAvail(),
                                  400);   /* gộp nhiều lần bấm liên tiếp thành một lần gửi */
  },

  /* ---------------- xếp ca ---------------- */

  async doAssign(el, boRa){
    if (this.busy) return;
    this.busy = true;
    try{
      await API.call('assign', {
        date: el.dataset.date,
        shift_id: Number(el.dataset.s),
        department_id: Number(el.dataset.p),
        employee_id: Number(el.dataset.e),
        remove: boRa ? 1 : 0
      });
      await this.render();
    }catch(e){
      toast(e.message, 'bad');
    }finally{
      this.busy = false;
    }
  },

  async luuGioiHan(el){
    const min = Number(document.getElementById('limMin').value || 0);
    const max = Number(document.getElementById('limMax').value || 0);
    el.disabled = true;
    try{ await API.call('sched_limits_save', {min, max}); toast('Đã lưu giới hạn buổi mỗi tuần', 'ok'); await this.render(); }
    catch(e){ el.disabled = false; toast(e.message, 'bad'); }
  },

  async xoaTuan(el){
    if (this.busy) return;
    if (!this.hoiLai(el, 'Xoá hết ca tuần này? Bấm lần nữa', el.textContent)) return;
    this.busy = true;
    try{
      const r = await API.call('assign_clear', {week: this.week});
      toast(`Đã xoá ${r.removed} chỗ`, 'ok');
      await this.render();
    }catch(e){ toast(e.message, 'bad'); }
    finally{ this.busy = false; }
  },

  async doAuto(lai){
    if (this.busy) return;
    /* Xoá cả ca quản lý tự tay xếp — nên phải bấm hai lần. */
    if (lai && !this.hoiLai(lai, 'Xoá hết (cả ca xếp tay) rồi xếp lại? Bấm lần nữa', lai.textContent)) return;
    this.busy = true;
    toast('Đang xếp…');
    try{
      const r = await API.call('assign_auto', {week: this.week, reset: lai ? 1 : 0});
      /* Nói thẳng cả phần máy không làm được. Báo "đã xếp xong" trong khi
         còn ô trống thì quản lý tin là xong, tới hôm đó mới vỡ. */
      const duBuoi = r.short.filter(x => x.ly_do === 'du_buoi').length;
      const parts = [(r.removed ? `Đã xoá ${r.removed}, xếp lại ${r.added} chỗ` : `Đã xếp ${r.added} chỗ`)];
      if (r.short.length) parts.push(`còn ${r.short.length} ô trống` + (duBuoi ? ` (${duBuoi} ô vì người rảnh đã đủ số buổi tối đa)` : ''));
      if ((r.under || []).length) parts.push('chưa đủ buổi tối thiểu: ' + r.under.map(x => `${x.name} ${x.week} buổi (rảnh ${x.free})`).join(', '));
      if (!r.short.length && !(r.under || []).length) parts.push('tuần này đủ người');
      toast(parts.join(' · '), r.short.length || (r.under || []).length ? 'warn' : 'ok');
      await this.render();
    }catch(e){
      toast(e.message, 'bad');
    }finally{
      this.busy = false;
    }
  },

  async doPublish(chot){
    try{
      const r = await API.call(chot ? 'schedule_publish' : 'schedule_unpublish',
                               {week: this.week});
      toast(chot ? `Đã chốt lịch · ${r.count} ca` : 'Đã mở lại để sửa', 'ok');
      await this.render();
    }catch(e){ toast(e.message, 'bad'); }
  },

  /* ---------------- nhân viên ---------------- */

  /* Ô chọn bộ phận là checkbox ẩn sau một cái chip — bấm chip thì đổi màu
     ngay, không thì người dùng bấm xong chẳng thấy gì thay đổi. */
  /* ---------------- quản lý sửa công ---------------- */

  ngayDangSua(){
    const r = (this.data.sheet1 || {rows: []}).rows.find(x => x.day === this.editDay);
    return r ? r.date : null;
  },

  async attSave(el){
    if (this.busy) return;
    const box  = el.closest('.ca');
    const date = this.ngayDangSua();
    if (!box || !date) return toast('Mất dấu ngày đang sửa, mở lại giúp mình.', 'bad');

    const vao = box.querySelector('.cin').value;
    const ra  = box.querySelector('.cout').value;
    if (!vao) return toast('Chưa nhập giờ vào.', 'bad');

    this.busy = true; el.disabled = true;
    try{
      const oBp = box.querySelector('.cbp');
      await API.call('attendance_save', {
        id: Number(el.dataset.id) || undefined,
        employee_id: this.emp,
        date, in: vao, out: ra,
        department_id: oBp ? Number(oBp.value) : 0,
        note: box.querySelector('.cnote').value
      });
      toast('Đã lưu giờ công', 'ok');
      this.tab = 'me';
      await this.render();
    }catch(e){
      toast(e.message, 'bad');
      el.disabled = false;
    }finally{ this.busy = false; }
  },

  /* Hỏi lại bằng CHÍNH cái nút vừa bấm, không dùng confirm() hay prompt():
     hộp thoại của trình duyệt bị chặn khi app chạy dạng đã-thêm-vào-màn-
     hình-chính, và lúc đó nút xoá im lặng không làm gì — đúng cái bẫy đã
     dính ở bảng lương. Bấm lần đầu nút đổi chữ thành câu hỏi, bấm lần nữa
     trong 4 giây mới thật sự làm; để yên thì nó tự trở về như cũ.

     Trả về true nghĩa là "đã xác nhận, làm đi". */
  hoiLai(el, hoi, chuCu){
    if (!el) return true;
    if (el.dataset.sure === '1') return true;
    el.dataset.sure = '1';
    el.textContent = hoi;
    el.classList.add('hoi');
    setTimeout(() => {
      if (el.isConnected){
        el.dataset.sure = '';
        el.textContent = chuCu;
        el.classList.remove('hoi');
      }
    }, 4000);
    return false;
  },

  async attDel(el){
    if (!this.hoiLai(el, 'Xoá thật?', 'Xoá')) return;
    el.disabled = true;
    try{
      await API.call('attendance_del', {id: Number(el.dataset.id)});
      toast('Đã xoá ca', 'ok');
      this.tab = 'me';
      await this.render();
    }catch(e){ toast(e.message, 'bad'); el.disabled = false; }
  },

  wireChips(){
    document.querySelectorAll('[data-chip]').forEach(chip => {
      chip.addEventListener('click', () => {
        setTimeout(() => chip.classList.toggle('on', chip.querySelector('input').checked), 0);
      });
    });
    const con = document.querySelector('[name="active"]');
    if (con) con.addEventListener('change', () =>
      con.closest('.pick').classList.toggle('on', con.checked));

    /* Thẻ hợp đồng: đào tạo ↔ chính thức đổi phần hiện bên dưới; ô thâm
       niên gõ tay chỉ còn ý nghĩa khi chính thức mà chưa khai ngày. */
    const hd = document.querySelector('.hdnv');
    if (hd){
      const ve = () => {
        const dt = hd.querySelector('[name="training"]:checked').value === '1';
        hd.querySelectorAll('.ptgat label').forEach(l => l.classList.toggle('on', l.querySelector('input').checked));
        hd.querySelector('.hddt').hidden = !dt;
        hd.querySelector('.hdct').hidden = dt;
        const tay = document.getElementById('tnTay');
        if (tay) tay.hidden = dt || !!hd.querySelector('[name="start_date"]').value;
      };
      hd.querySelectorAll('[name="training"], [name="start_date"]').forEach(i => i.addEventListener('change', ve));
    }
  },

  /* Máy quầy vào lại bằng mã 6 số chủ / quản lý tạo trên điện thoại. */
  async vaoBangMa(form){
    if (this.busy) return;
    const btn = form.querySelector('button');
    this.busy = true; btn.disabled = true;
    try{
      const r = await API.call('counter_code_login', {code: String(new FormData(form).get('code')).replace(/\D/g, '')});
      API.save(r.token, r.user);
      this.donTrangThai();
      this.tab = this.tabVao();
      toast('Máy quầy đã vào lại', 'ok');
      await this.render();
    }catch(err){ toast(err.message, 'bad'); btn.disabled = false; }
    finally{ this.busy = false; }
  },

  /* Đăng xuất máy quầy: máy chủ kiểm số + mật khẩu chủ / quản lý. */
  async dangXuatQuay(form){
    const f = new FormData(form);
    const btn = form.querySelector('button');
    btn.disabled = true;
    try{
      await API.call('logout', {mgr_phone: String(f.get('phone')).replace(/\D/g, ''), mgr_password: String(f.get('password')).trim()});
      API.clear();
      this.donTrangThai();
      this.tab = 'home';
      this.render();
    }catch(err){ toast(err.message, 'bad'); btn.disabled = false; }
  },

  /* Thiết bị đang đăng nhập của người đang sửa. */
  async taiMay(e){
    const box = document.getElementById('mayDs');
    if (!box) return;
    try{
      const r = await API.call('sessions_list', {employee_id: e.id});
      if (document.getElementById('mayDs')) document.getElementById('mayDs').innerHTML = Views.mayDs(r.rows, e.role === 'counter');
    }catch(err){ box.innerHTML = `<span class="dim">${esc(err.message)}</span>`; }
  },

  async daMay(el){
    const e = this.editing;
    if (!e || !this.hoiLai(el, 'Bấm lần nữa', el.textContent)) return;
    el.disabled = true;
    try{
      await API.call('session_kick', {employee_id: e.id, sid: el.dataset.sid});
      toast('Đã đăng xuất thiết bị đó', 'ok');
      this.data.emps = null;
      this.taiMay(e);
    }catch(err){ el.disabled = false; toast(err.message, 'bad'); }
  },

  async taoMaQuay(el){
    el.disabled = true;
    try{
      const r = await API.call('counter_code', {id: Number(el.dataset.id)});
      const het = new Date(r.expires_at * 1000).toLocaleTimeString('vi-VN', {hour: '2-digit', minute: '2-digit'});
      document.getElementById('quayMaBox').innerHTML = `<b>Mã đăng nhập ${esc(r.name)}</b>
        <div class="quaymaso">${r.code.slice(0, 3)} ${r.code.slice(3)}</div>
        <p class="dim" style="margin:0 0 10px">Gõ vào màn đăng nhập ở quầy → “Vào lại bằng mã”. Dùng một lần, hết hạn lúc ${het}.</p>
        <button class="btn ghost nho" data-act="quayMa" data-id="${el.dataset.id}">Tạo mã khác</button>`;
    }catch(err){ el.disabled = false; toast(err.message, 'bad'); }
  },

  /* Xoá nhân viên — bấm hai lần. Người đã có lịch sử thì máy chủ chỉ ẩn đi. */
  async delEmp(el){
    const nv = this.editing;
    if (!nv || !this.hoiLai(el, `Xoá ${nv.name}? Bấm lần nữa`, 'Xoá nhân viên')) return;
    el.disabled = true;
    try{
      const r = await API.call('employee_del', {id: nv.id});
      toast(r.hard ? `Đã xoá ${nv.name}` : `Đã xoá ${nv.name} khỏi danh sách — lịch sử công / bán hàng vẫn giữ`, 'ok');
      this.data.emps = null;
      this.editing = null;
      this.go('staff');
    }catch(err){ el.disabled = false; toast(err.message, 'bad'); }
  },

  /* Chuyên cần: tự động → đạt → không đạt → tự động. */
  async ccDoi(el){
    const ke = {auto: 1, yes: 0, no: -1}[el.dataset.mode];
    el.disabled = true;
    try{ await API.call('payroll_save', {id: Number(el.dataset.id), qty: ke}); await this.render(); }
    catch(e){ el.disabled = false; toast(e.message, 'bad'); }
  },

  async levelSave(el){
    const levels = [...document.querySelectorAll('.lvbang tr[data-lv]')].map(tr => ({
      m: doiSo(tr.querySelector('[data-k="m"]').value), tn: doiSo(tr.querySelector('[data-k="tn"]').value),
      cc: doiSo(tr.querySelector('[data-k="cc"]').value)}));
    el.disabled = true;
    try{
      await API.call('luong_level_save', {levels, cc_buoi: Number(document.getElementById('ccBuoi').value),
        cc_tre: Number(document.getElementById('ccTre').value), cc_phut: Number(document.getElementById('ccPhut').value),
        cc_du: Number(document.getElementById('ccDu').value)});
      toast('Đã lưu bảng Level', 'ok');
      await this.render();
    }catch(e){ el.disabled = false; toast(e.message, 'bad'); }
  },

  /* Mở mục ⚙ Bảng Level lần đầu thì mới tải. */
  wireLevel(){
    const box = document.getElementById('levelBox');
    if (!box) return;
    box.addEventListener('toggle', async () => {
      if (!box.open || box.dataset.nap) return;
      box.dataset.nap = '1';
      try{
        const r = await API.call('luong_level_get', {});
        document.getElementById('levelForm').innerHTML = Views.levelForm(r.levels, r.cc);
      }catch(e){ toast(e.message, 'bad'); }
    });
  },

  async chinhThuc(el){
    if (!this.hoiLai(el, 'Chuyển chính thức từ hôm nay? Bấm lần nữa', el.textContent)) return;
    el.disabled = true;
    try{
      const r = await API.call('employee_official', {id: Number(el.dataset.id)});
      toast(`Đã chuyển chính thức từ ${r.date.split('-').reverse().join('/')} — giờ công từ hôm nay tính thù lao, Level 0`, 'ok');
      this.data.emps = null;
      this.editing = null;
      this.go('staff');
    }catch(e){ el.disabled = false; toast(e.message, 'bad'); }
  },

  async saveEmp(form){
    const f = new FormData(form);
    /* Cắt khoảng trắng hai đầu ngay từ đây. Máy chủ cũng cắt, nhưng cắt ở
       đây thì con số ký tự kiểm bên dưới mới đúng với cái thật sự được lưu. */
    const pin = String(f.get('password') || '').trim();
    const id  = Number(f.get('empId'));

    if (!id && pin.length < 6) return toast('Người mới phải đặt mật khẩu từ 6 ký tự.', 'bad');
    if (pin && pin.length < 6) return toast('Mật khẩu phải từ 6 ký tự trở lên.', 'bad');

    try{
      await API.call('employee_save', {
        id: id || undefined,
        name:  String(f.get('name')).trim(),
        phone: String(f.get('phone')).replace(/\D/g, ''),
        role:  f.get('role'),
        rate:  Number(String(f.get('rate') || '0').replace(',', '.').replace(/[^\d.]/g,'')) || 0,
        /* Thâm niên gõ theo đồng ("2.000", "2k", "2" = 2.000đ), lưu theo nghìn như hệ số. */
        seniority: doiTien(f.get('seniority')) / 1000,
        training: f.get('training') === '1' ? 1 : 0,
        start_date: f.get('training') === '1' ? '' : String(f.get('start_date') || ''),
        level_hold: Number(f.get('level_hold') ?? -1),
        password: pin || undefined,
        active: id ? (f.get('active') ? 1 : 0) : 1,
        departments: [...form.querySelectorAll('[name="dept"]:checked')].map(i => Number(i.value))
      });
      /* Đọc ngược lại mật khẩu vừa đặt. Ô này là type="text" nên quản lý
         nhìn thấy lúc gõ, nhưng gõ xong màn hình chuyển đi mất — mà đây
         đúng là cái họ cần đọc cho nhân viên nghe. */
      toast(pin ? `Đã lưu. Mật khẩu của ${String(f.get('name')).trim()}: ${pin}`
                : (id ? 'Đã lưu' : 'Đã thêm nhân viên'), 'ok');
      this.data.emps = null;
      this.editing = null;
      this.go('staff');
    }catch(e){ toast(e.message, 'bad'); }
  },

  /* ---------------- xác nhận đăng ký ca ---------------- */

  /* Gửi bản nháp đang chờ. Phải gọi được từ ngoài, vì chuyển sang bộ phận
     khác là vẽ lại màn hình bằng dữ liệu MỚI TẢI VỀ — mà lần bấm cuối có
     thể còn nằm trong hàng đợi 400ms, chưa kịp tới máy chủ. Không đẩy đi
     trước thì nó bị bản trên máy chủ ghi đè, và người dùng thấy cái mình
     vừa bấm tự bỏ tick. */
  async luuNhapAvail(){
    if (!this._availCho) return;
    this._availCho = false;
    clearTimeout(this._availTimer);
    try{
      await API.call('availability_save', {week: this.week, chosen: this.data.avail.chosen});
    }catch(e){
      toast(e.message, 'bad');
      this.render();
    }
  },

  async submitAvail(){
    if (this.busy) return;
    this.busy = true;
    const btn = document.getElementById('btnXacNhan');
    if (btn){ btn.disabled = true; btn.textContent = 'Đang gửi…'; }
    try{
      /* Gửi kèm cả danh sách đang tick, để lần bấm này vừa lưu vừa chốt —
         không phụ thuộc vào việc lần lưu nháp trước đó đã kịp chạy chưa. */
      clearTimeout(this._availTimer);
      this._availCho = false;
      const r = await API.call('availability_save', {
        week: this.week, chosen: this.data.avail.chosen, submit: 1
      });
      toast(`Đã gửi ${r.count} buổi rảnh cho quản lý`, 'ok');
      await this.render();
    }catch(e){
      toast(e.message, 'bad');
      if (btn){ btn.disabled = false; btn.textContent = 'Xác nhận đăng ký'; }
    }finally{
      this.busy = false;
    }
  },

  /* ---------------- bảng lương ---------------- */

  async payAdd(source){
    try{
      /* Dòng theo giờ phải nói rõ lấy giờ của bên nào — máy chủ tự đặt tên
         và lấy sẵn hệ số của bên đó, nên thêm xong là dùng được luôn. */
      const chon = document.getElementById('bpMoi');
      /* Bảng đã tách theo bên thì mọi dòng thêm vào đều thuộc bảng đang mở;
         chưa tách thì hỏi bên nào qua ô chọn bên cạnh nút. */
      const bp = this.data.pay.split ? this.data.pay.department_id
               : (source === 'hours' && chon ? Number(chon.value) : 0);
      await API.call('payroll_add', {
        employee_id: this.emp,
        month: this.data.pay.month,
        source,
        department_id: bp,
        label: source === 'hours' ? '' : 'Khoản mới'
      });
      await this.render();
    }catch(e){ toast(e.message, 'bad'); }
  },

  async payCopy(){
    const truoc = this.data.pay.prev_month;
    if (!this.hoiLai(document.querySelector('[data-act="payCopy"]'),
                     `Thay hết bảng tháng này bằng tháng ${truoc}?`,
                     'Chép từ tháng trước')) return;
    try{
      const r = await API.call('payroll_copy', {
        employee_id: this.emp, month: this.data.pay.month,
        department_id: this.data.pay.split ? this.data.pay.department_id : undefined
      });
      toast(`Đã chép ${r.count} khoản từ tháng ${r.from}. Nhớ điền lại giá trị.`, 'ok');
      await this.render();
    }catch(e){ toast(e.message, 'bad'); }
  },

  /* Vẽ bảng lương thành ảnh rồi mở bảng chia sẻ của máy — trên điện thoại
     là gửi thẳng sang Zalo được, trên máy tính thì tải file về. */
  async sharePay(){
    try{
      const d  = this.data.pay;
      const cv = veBangLuong(d, this.tenQuan || '');
      /* Tên file kèm tên bên: nhân viên làm hai bên nhận hai tấm ảnh, trùng
         tên thì tấm sau đè tấm trước ngay trong thư mục Tải về. */
      const ben = d.split ? '-' + khongDau(d.department) : '';
      const ten = `luong-${khongDau(d.employee.name)}${ben}-${d.month}.png`;
      const kq = await guiAnh(cv, ten);
      if (kq === 'downloaded') toast('Đã tải ảnh bảng lương về máy', 'ok');
      else if (kq === 'shared') toast('Đã gửi', 'ok');
    }catch(e){ toast(e.message, 'bad'); }
  },

  async payPublish(el, all){
    const d = this.data.pay;
    if (all && !this.hoiLai(el, `Gửi bảng lương tháng ${Number(d.month.slice(5))} cho mọi người? Bấm lần nữa`, el.textContent)) return;
    try{
      const r = await API.call('payroll_publish', {employee_id: d.employee.id, month: d.month, all: all ? 1 : 0});
      toast(all ? `Đã gửi cho ${r.count} người` : `Đã gửi cho ${d.employee.name}`, 'ok');
      await this.render();
    }catch(e){ toast(e.message, 'bad'); }
  },

  async payUnpublish(el){
    if (!this.hoiLai(el, 'Nhân viên sẽ không thấy nữa — bấm lần nữa', 'Thu lại')) return;
    try{
      await API.call('payroll_unpublish', {employee_id: this.data.pay.employee.id, month: this.data.pay.month});
      toast('Đã thu lại', 'ok');
      await this.render();
    }catch(e){ toast(e.message, 'bad'); }
  },

  /* Nhân viên lưu ảnh bảng lương của mình — cùng mẫu ảnh chủ vẫn gửi. */
  async luongAnh(i){
    try{
      const b = this.data.luong.sheets[i];
      const cv = veBangLuong(b, this.tenQuan || '');
      const ten = `luong-${khongDau(b.employee.name)}${b.split ? '-' + khongDau(b.department) : ''}-${b.month}.png`;
      const kq = await guiAnh(cv, ten);
      if (kq === 'downloaded') toast('Đã tải ảnh về máy', 'ok');
    }catch(e){ toast(e.message, 'bad'); }
  },

  async payDel(el){
    if (!this.hoiLai(el, '✓?', '×')) return;
    try{
      await API.call('payroll_del', {id: Number(el.dataset.id)});
      await this.render();
    }catch(e){ toast(e.message, 'bad'); }
  },

  /* Lưu khi rời ô hoặc bấm Enter. Tính lại thành tiền và tổng ngay tại
     chỗ trước khi gửi, để con số nhảy theo lúc gõ chứ không đợi máy chủ. */
  wirePayroll(){
    const bang = document.getElementById('bangLuong');
    if (!bang) return;

    const tinhLai = () => {
      let tong = 0;
      bang.querySelectorAll('tbody tr.plrow').forEach(tr => {
        const oGiaTri = tr.querySelector('[data-f="qty"]');
        /* Dòng theo giờ công: lấy số giờ ĐẦY ĐỦ giấu trong data-v, không lấy
           con số đang hiển thị — cái đó đã làm tròn để cho dễ đọc, nhân với
           hệ số thì lệch tiền so với máy chủ. */
        const qty  = oGiaTri ? doiSo(oGiaTri.value)
                             : Number(tr.querySelector('.tugio').dataset.v || 0);
        const oHs  = tr.querySelector('[data-f="rate"]');
        const rate = oHs ? doiSo(oHs.value) : Number((tr.querySelector('.hsco') || {dataset: {}}).dataset.v || 0);
        const tien = Math.round(qty * rate * 10) / 10;
        tong += tien;
        const o = tr.querySelector('[data-tien]');
        o.textContent = tienLuong(tien); o.classList.toggle('zero', !tien);
      });
      document.getElementById('tongLuong').textContent = tienLuong(tong);
      const tren = document.getElementById('tongTren'); if (tren) tren.textContent = tienLuong(tong);
    };

    bang.querySelectorAll('.o').forEach(o => {
      o.addEventListener('input', tinhLai);
      o.addEventListener('keydown', e => { if (e.key === 'Enter') o.blur(); });
      o.addEventListener('change', async () => {
        const tr = o.closest('tr');
        const f  = o.dataset.f;
        const data = {id: Number(tr.dataset.id)};
        data[f] = (f === 'label' || f === 'note') ? o.value : doiSo(o.value);
        try{
          await API.call('payroll_save', data);
          /* Đọc lại tổng từ máy chủ: nó mới là nơi tính đúng số lẻ của giờ
             công, phần tính tại chỗ chỉ để nhìn cho mượt lúc gõ.

             Phải hỏi ĐÚNG bảng đang mở. Thiếu department_id thì máy chủ trả
             bảng đầu tiên, tổng dưới chân bảng hoá ra tổng của bên khác —
             và tệ hơn: this.data.pay thành dữ liệu bên khác, nên bấm "Gửi
             bảng này" ngay sau đó là gửi nhầm bảng lương cho nhân viên. */
          this.data.pay = await API.call('payroll_get', {
            employee_id: this.emp, month: this.data.pay.month,
            department_id: this.data.pay.split ? this.data.pay.department_id : undefined
          });
          document.getElementById('tongLuong').textContent = tienLuong(this.data.pay.total);
          const tren = document.getElementById('tongTren'); if (tren) tren.textContent = tienLuong(this.data.pay.total);
          const moi = this.data.pay.rows.find(r => r.id === Number(tr.dataset.id));
          if (moi){ const o = tr.querySelector('[data-tien]'); o.textContent = tienLuong(moi.amount); o.classList.toggle('zero', !moi.amount); }
        }catch(e){ toast(e.message, 'bad'); }
      });
    });
  },

  async doiMatKhau(form){
    const f = new FormData(form);
    const moi = String(f.get('new_password')).trim();
    if (moi !== String(f.get('confirm')))
      return toast('Hai ô mật khẩu mới không giống nhau.', 'bad');
    if (moi.length < 6)
      return toast('Mật khẩu mới phải từ 6 ký tự trở lên.', 'bad');
    try{
      await API.call('change_password', {
        old_password: String(f.get('old_password')).trim(), new_password: moi
      });
      toast('Đã đổi mật khẩu', 'ok');
      this.go('more');
    }catch(e){ toast(e.message, 'bad'); }
  },

  /* ---------------- sổ tay ---------------- */

  /* Tìm ngay khi gõ (không dấu cũng ra; gõ mã "A3" thì ra đúng điều đó),
     và cuộn tới điều đang được mở. */
  wireSoTay(){
    const tim = document.getElementById('stTim');
    if (tim) tim.addEventListener('input', () => {
      const raw = tim.value.trim().toLowerCase();
      const q = timChu(raw).split(' ').filter(Boolean);
      const laMa = /^[a-z]{1,2}\d{1,3}$/.test(raw);
      let thay = 0;
      document.querySelectorAll('.stmuc').forEach(m => {
        let co = 0;
        m.querySelectorAll('.stdieu').forEach(d => {
          const khop = laMa ? d.dataset.ma === raw : q.every(t => d.dataset.tim.includes(t));
          d.hidden = !khop; if (khop) co++;
        });
        m.hidden = !!raw && !co; thay += co;
      });
      document.getElementById('stTrong').hidden = thay > 0 || !raw;
    });
    if (this.stMo){
      const d = document.querySelector(`.stdieu[data-id="${this.stMo}"]`);
      if (d){ d.open = true; setTimeout(() => d.scrollIntoView({block: 'start', behavior: 'smooth'}), 60); }
      this.stMo = null;
    }
  },

  soTayAct(act, el){
    const tai = async (fn, loi) => { try{ await fn(); }catch(e){ if (loi) loi(); toast(e.message, 'bad'); } };
    const rows = (this.data.soTay || {}).rows || [];
    const id = Number(el.dataset.id);
    const doi = (lenh, data) => tai(async () => { await API.call(lenh, data); await this.render(); });
    switch (act){
      case 'stNhom': this.stNhom = el.dataset.id ? Number(el.dataset.id) : ''; return this.render();
      case 'stMo': {
        const r = rows.find(x => x.no === Number(el.dataset.no));
        this.stMo = r ? r.id : null; this.stNhom = ''; return this.render();
      }
      case 'stThem': this.stSua = this.stNhom ? {cat_id: this.stNhom} : {}; return this.go('soTayEdit');
      case 'stSua':  this.stSua = rows.find(r => r.id === id) || {}; return this.go('soTayEdit');
      case 'stXep':  this.stXep = !this.stXep; return this.render();
      case 'stLen': case 'stXuong':
        return doi('handbook_move', {id, dir: act === 'stLen' ? -1 : 1});
      case 'stMucLen': case 'stMucXuong':
        return doi('handbook_cat_move', {id, dir: act === 'stMucLen' ? -1 : 1});
      case 'stMucTen': {
        const o = document.querySelector(`.stmucten[data-id="${id}"]`);
        if (!o.value.trim()) return toast('Tên mục đang trống.', 'bad');
        return tai(async () => { await API.call('handbook_cat_save', {id, name: o.value.trim()}); toast('Đã đổi tên mục', 'ok'); await this.render(); });
      }
      case 'stMucThem': {
        const o = document.getElementById('stMucMoiTen');
        if (!o.value.trim()) return toast('Gõ tên mục mới trước.', 'bad');
        return tai(async () => { await API.call('handbook_cat_save', {name: o.value.trim()}); toast('Đã thêm mục', 'ok'); await this.render(); });
      }
      case 'stMucXoa':
        if (!this.hoiLai(el, 'Xoá?', '✕')) return;
        return doi('handbook_cat_del', {id});
      case 'stMau':
        el.disabled = true;
        return tai(async () => { const r = await API.call('handbook_seed'); toast(`Đã thêm ${r.count} điều mẫu dạng nháp — đọc lại, sửa rồi tick “Hiện cho nhân viên”`, 'ok'); await this.render(); },
                   () => { el.disabled = false; });
      case 'stChep': {
        const r = rows.find(x => x.id === id);
        if (!r || !r.code) return;
        const chu = `Bạn xem Sổ tay điều ${r.code}: “${r.title}” nhé. Mở app → Thêm → Sổ tay, hoặc bấm ${location.origin}${location.pathname}#sotay-${r.code}`;
        const xong = () => toast('Đã chép lời nhắn — dán vào Zalo gửi nhân viên', 'ok');
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(chu).then(xong, () => toast(chu));
        else toast(chu);
        return;
      }
      case 'stSave': {
        const g = k => document.getElementById(k);
        const mucMoi = g('stMuc').value === 'new';
        const data = {id: Number(g('stId').value) || undefined, ask_id: Number(g('stAsk').value) || undefined,
          title: g('stTen').value.trim(), body: g('stThan').value.replace(/\s+$/, ''),
          cat_id: mucMoi ? undefined : Number(g('stMuc').value), cat_new: mucMoi ? g('stMucMoi').value.trim() : undefined,
          active: g('stHien').checked ? 1 : 0};
        if (mucMoi && !data.cat_new) return toast('Gõ tên mục mới, hoặc chọn một mục có sẵn.', 'bad');
        if (!data.title) return toast('Chưa viết câu hỏi / tiêu đề.', 'bad');
        el.disabled = true;
        return tai(async () => {
          const r = await API.call('handbook_save', data);
          toast(r.code ? `Đã lưu — điều ${r.code}` : 'Đã lưu bản nháp', 'ok');
          this.stMo = r.id; this.stSua = null; this.stNhom = ''; await this.go('soTay');
        }, () => { el.disabled = false; });
      }
      case 'stXoa':
        if (!this.hoiLai(el, 'Xoá điều này? Bấm lần nữa', 'Xoá điều này')) return;
        return tai(async () => { await API.call('handbook_del', {id}); toast('Đã xoá', 'ok'); this.stSua = null; await this.go('soTay'); });
      case 'stHoi': {
        const o = document.getElementById('stHoiChu');
        if (o.value.trim().length < 5) return toast('Viết rõ câu hỏi / góp ý một chút nhé.', 'bad');
        el.disabled = true;
        return tai(async () => { await API.call('handbook_ask', {text: o.value.trim()}); toast('Đã gửi — quản lý trả lời thì app báo cho bạn', 'ok'); await this.render(); },
                   () => { el.disabled = false; });
      }
      case 'stTraLoi': {
        const k = el.closest('.sthoidong');
        const so = Number(k.querySelector('.stchon').value), loi = k.querySelector('.stloi').value.trim();
        if (!so && !loi) return toast('Chọn một điều hoặc viết câu trả lời.', 'bad');
        el.disabled = true;
        return tai(async () => { await API.call('handbook_answer', {id, answer_no: so, reply: loi}); toast('Đã trả lời', 'ok'); await this.render(); },
                   () => { el.disabled = false; });
      }
      case 'stVietMoi': {
        const a = ((this.data.soTay || {}).asks || []).find(x => x.id === id) || {};
        this.stSua = {title: a.text || '', ask_id: a.id, ask_text: a.text, ask_name: a.name};
        return this.go('soTayEdit');
      }
      case 'stHoiXoa':
        if (!this.hoiLai(el, 'Xoá câu này? Bấm lần nữa', 'Xoá')) return;
        return tai(async () => { await API.call('handbook_answer', {id, del: 1}); await this.render(); });
    }
    return false;
  },

  async paySumPublish(el){
    const d = this.data.paySum;
    if (!this.hoiLai(el, `Gửi bảng lương tháng ${Number(d.month.slice(5))} cho mọi người? Bấm lần nữa`, el.textContent)) return;
    try{
      const r = await API.call('payroll_publish', {month: d.month, all: 1});
      toast(`Đã gửi cho ${r.count} người`, 'ok');
      await this.render();
    }catch(e){ toast(e.message, 'bad'); }
  },

  downloadPaySumCsv(){
    const d = this.data.paySum;
    if (!d) return;
    const q = s => `"${String(s == null ? '' : s).replace(/"/g,'""')}"`;
    const dong = [['Nhân viên', 'Giờ công', 'Lương giờ', 'Thâm niên', 'Chuyên cần', 'Khoản khác', 'Tổng'].map(q).join(',')]
      .concat(d.rows.map(r => [q(r.name), q(String(r.hours).replace('.', ',')), ...['gio', 'tn', 'cc', 'khac', 'total'].map(k => q(Math.round(r[k] * 1000)))].join(',')))
      .concat([[q('Cộng'), q(String(d.sum.hours).replace('.', ',')), ...['gio', 'tn', 'cc', 'khac', 'total'].map(k => q(Math.round(d.sum[k] * 1000)))].join(',')]);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['\uFEFF' + dong.join('\n')], {type: 'text/csv;charset=utf-8'}));
    a.download = `tong-luong-${d.month}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  },

  /* Nhân viên báo giờ về thật của ca quên chấm ra. */
  async forgotClaim(el){
    const o = el.closest('.quendong').querySelector('.quengio');
    if (!o.value) return toast('Chọn giờ bạn về hôm đó đã.', 'bad');
    el.disabled = true;
    try{
      await API.call('forgot_claim', {id: Number(el.dataset.id), time: o.value});
      toast(`Đã báo về lúc ${o.value} — chờ quản lý duyệt`, 'ok');
      await this.render();
    }catch(e){ el.disabled = false; toast(e.message, 'bad'); }
  },

  async forgotApprove(el){
    el.disabled = true;
    try{
      await API.call('forgot_approve', {id: Number(el.dataset.id)});
      toast('Đã duyệt giờ về — công tự tính lại', 'ok');
      await this.render();
    }catch(e){ el.disabled = false; toast(e.message, 'bad'); }
  },

  async loiClear(el){
    if (!this.hoiLai(el, 'Xoá hết nhật ký lỗi? Bấm lần nữa', el.textContent)) return;
    try{ await API.call('loi_clear'); toast('Đã xoá nhật ký lỗi', 'ok'); await this.render(); }
    catch(e){ toast(e.message, 'bad'); }
  },

  downloadPayCsv(){
    const d = this.data.pay;
    if (!d) return;
    const q = s => `"${String(s == null ? '' : s).replace(/"/g,'""')}"`;
    const so = n => String(n).replace('.', ',');
    const dong = [
      [q('Bảng lương'), q(d.employee.name), q('tháng ' + d.month),
       q(d.split ? d.department : '')].join(','),
      ['Khoản','Giá trị','Hệ số (nghìn)','Thành tiền (đồng)','Ghi chú'].map(q).join(',')
    ];
    for (const r of d.rows)
      dong.push([q(r.label), q(so(r.qty)), q(so(r.rate)), q(Math.round(r.amount * 1000)),
                 q(r.note || '')].join(','));
    dong.push([q('Tổng lương'), q(''), q(''), q(Math.round(d.total * 1000)), q('')].join(','));

    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + dong.join('\n')],
                                          {type:'text/csv;charset=utf-8'}));
    a.download = `luong-${khongDau(d.employee.name)}`
               + `${d.split ? '-' + khongDau(d.department) : ''}-${d.month}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  },

  /* ---------------- bảng công một người ---------------- */

  /* Hệ số sửa bằng ô nhập ngay trong thẻ, không dùng prompt().

     prompt() bị trình duyệt chặn khi app chạy dạng đã-thêm-vào-màn-hình-
     chính: bấm vào không có gì xảy ra, cũng không báo lỗi. Bảng lương đã
     dính đúng bẫy này một lần rồi. */
  wireRate(){
    document.querySelectorAll('.bprate').forEach(o => {
      o.addEventListener('keydown', e => { if (e.key === 'Enter') o.blur(); });
      o.addEventListener('change', async () => {
        const n = doiSo(o.value);
        if (n < 0) return toast('Hệ số không âm được.', 'bad');
        try{
          /* department_id 0 = hệ số chung của người này; khác 0 = riêng cho
             bên đó. Xoá trắng ô của một bên là bỏ hệ số riêng, quay về dùng
             chung — chứ không phải "bên này trả 0 đồng". */
          await API.call('rate_save', {
            employee_id: this.emp, department_id: Number(o.dataset.bp) || 0, rate: n
          });
          toast('Đã lưu hệ số', 'ok');
          await this.render();
        }catch(e){ toast(e.message, 'bad'); }
      });
    });
  },

  /* Xuất đúng bảng đang nhìn, kể cả dòng ngày nghỉ, để dán vào Excel là ra
     y hệt bản đang dùng. */
  downloadEmpCsv(){
    const d = this.data.sheet1;
    if (!d) return;
    const q = s => `"${String(s == null ? '' : s).replace(/"/g,'""')}"`;
    const dong = [
      [q(d.employee.name), q('Hệ số'), q(d.employee.rate || '')].join(','),
      ['','Giờ vào','Giờ ra','Số giờ làm','Ghi chú'].map(q).join(',')
    ];
    for (const r of d.rows)
      dong.push([q('Ngày ' + r.day), q(r.in || ''), q(r.out || ''),
                 q(r.hours ? String(r.hours).replace('.', ',') : ''), q(r.note)].join(','));
    dong.push([q(''), q(''), q('Tổng giờ'), q(String(d.total_hours).replace('.', ',')), q('')].join(','));
    if (d.total_pay !== null)
      dong.push([q(''), q(''), q('Thành tiền'), q(String(d.total_pay).replace('.', ',')), q('')].join(','));

    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + dong.join('\n')],
                                          {type:'text/csv;charset=utf-8'}));
    a.download = `cong-${d.employee.name.replace(/\s+/g,'-')}-${d.month}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  },

  /* ---------------- cài đặt ---------------- */

  wireSettings(){
    /* Đổi chế độ thì ẩn/hiện đúng phần liên quan ngay, không đợi bấm Lưu —
       người dùng cần thấy hậu quả của lựa chọn lúc đang chọn. */
    document.querySelectorAll('.pick input').forEach(r => {
      r.addEventListener('change', () => {
        const mode = r.value;
        document.querySelectorAll('.pick').forEach(p =>
          p.classList.toggle('on', p.querySelector('input').checked));
        document.getElementById('gpsSettings').hidden   = (mode === 'code');
        document.getElementById('kioskSettings').hidden = (mode === 'gps');
      });
    });
  },

  /* Đặt vị trí quán bằng chính máy đang đứng tại quán. Gõ tay toạ độ sáu
     chữ số thập phân thì sai một chữ là lệch cả cây số. */
  async getShopPos(){
    if (this.busy) return;
    this.busy = true;
    toast('Đang đo vị trí…');
    try{
      const pos = await getPosition();
      if (pos.lat === undefined){
        toast('Không lấy được vị trí. Bật quyền Vị trí cho trình duyệt rồi thử lại.', 'bad');
        return;
      }
      this.data.newShopPos = pos;
      await API.call('settings_save', {shop_lat: pos.lat, shop_lng: pos.lng});
      toast('Đã ghi vị trí quán', 'ok');
      await this.render();
    }catch(e){
      toast(e.message, 'bad');
    }finally{
      this.busy = false;
    }
  },

  async saveSettings(){
    const mode = document.querySelector('.pick input:checked');
    const rad  = document.getElementById('radius');
    try{
      await API.call('settings_save', {
        punch_mode: mode ? mode.value : undefined,
        shop_radius_m: rad ? Number(rad.value) : undefined
      });
      toast('Đã lưu', 'ok');
      await this.render();
    }catch(e){ toast(e.message, 'bad'); }
  },

  /* Cấp đường dẫn riêng cho máy ở quầy. Hiện ra để chép sang máy đó —
     không gửi qua đâu cả, ai cầm được đường dẫn này là xem được mã. */
  async kioskLink(){
    try{
      const r = await API.call('kiosk_link');
      const url = location.origin + location.pathname + '?kiosk=' + r.token;
      const box = document.getElementById('kioskSettings');
      box.insertAdjacentHTML('beforeend',
        `<div class="copybox">${url}</div>
         <p class="dim" style="margin:8px 0 0">Mở đường dẫn này trên máy đặt ở quầy,
         rồi để nguyên màn hình đó. Chép xong nên xoá khỏi lịch sử trình duyệt của bạn.</p>`);
      toast('Đã tạo. Chép đường dẫn sang máy quầy.', 'ok');
    }catch(e){ toast(e.message, 'bad'); }
  },

  /* ---------------- xuất CSV ---------------- */

  /* Tạo file ngay trong trình duyệt, không phiền máy chủ. Có BOM để Excel
     trên Windows mở ra không thành "TrÆ°Æ¡ng". */
  wireMonth(){
    const m = document.getElementById('month');
    if (m) m.addEventListener('change', () => { this.data.month = m.value; this.render(); });
  },

  downloadCsv(){
    const d = this.data.sheet;
    if (!d) return;
    const q = t => `"${String(t == null ? '' : t).replace(/"/g,'""')}"`;
    const csv = ['Bộ phận,Tên,Số ca,Số giờ,Ca cần xem lại']
      .concat(d.rows.map(r =>
        `${q(r.department || 'Chưa xếp bộ phận')},${q(r.name)},${r.shifts},${r.hours},${r.flagged}`))
      .join('\n');

    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + csv], {type:'text/csv;charset=utf-8'}));
    a.download = `bang-cong-${d.month}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
};

/* ---------------- thông báo ngắn ---------------- */

let toastTimer;
function toast(msg, kind = ''){
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.className = 'toast ' + kind;
  el.hidden = false;
  clearTimeout(toastTimer);
  /* Câu dài thì để lâu hơn. Thông báo kiểu "Mật khẩu của Ngọc: abc123" mà
     biến mất sau ba giây thì đọc không kịp, mà đó lại đúng là câu cần đọc. */
  toastTimer = setTimeout(() => { el.hidden = true; },
                          Math.min(9000, Math.max(3200, msg.length * 90)));
}

/* Đợi mọi file js nạp xong mới chạy: gym.js đứng SAU file này và gắn thêm
   màn hình vào App. Gọi ngay ở đây thì lượt vẽ đầu tiên chạy trước khi
   gym.js kịp nạp, và mở app ra trúng tab Hội viên là trang trắng. */
document.addEventListener('DOMContentLoaded', () => App.start());
