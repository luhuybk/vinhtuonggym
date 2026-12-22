/* Các màn hình. Mỗi hàm trả về chuỗi HTML, app.js gắn vào #view và lo
   phần bấm nút. Tách ra vậy để sửa giao diện không đụng vào luồng.     */

const esc = s => String(s == null ? '' : s)
  .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');

/* Tiền lương: hệ số và giá trị gõ theo NGHÌN đồng (18 = 18.000đ/giờ), nhưng
   thành tiền hiện đủ đồng cho ai đọc cũng hiểu: 17,9 → 17.900đ. */
/* "Android · Chrome" từ chuỗi User-Agent — đủ để chủ nhận ra máy nào. */
const tenMay = ua => {
  ua = ua || '';
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android'
    : /Windows/.test(ua) ? 'Windows' : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'Không rõ máy';
  const tr = /Zalo/i.test(ua) ? 'Zalo' : /coc_coc|CocCoc/i.test(ua) ? 'Cốc Cốc' : /Edg\//.test(ua) ? 'Edge'
    : /Firefox|FxiOS/.test(ua) ? 'Firefox' : /CriOS|Chrome/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : '';
  return os + (tr ? ' · ' + tr : '');
};
const laMayTinh = ua => /Windows|Macintosh|Linux x86|CrOS/.test(ua || '') && !/Android|iPhone|iPad/.test(ua || '');

/* "1 năm 3 tháng" kể từ ngày vào làm — để chủ cân mức thâm niên. */
const thoiGianLam = ts => {
  const a = new Date(ts * 1000), b = new Date();
  let m = (b.getFullYear() - a.getFullYear()) * 12 + b.getMonth() - a.getMonth() - (b.getDate() < a.getDate() ? 1 : 0);
  if (m < 1) return 'chưa tới 1 tháng';
  const y = Math.floor(m / 12); m %= 12;
  return [y ? y + ' năm' : '', m ? m + ' tháng' : ''].filter(Boolean).join(' ');
};
const tienLuong = n => Math.round((n || 0) * 1000).toLocaleString('vi-VN') + 'đ';

/* Số người TÍNH vào một ô lịch — người đang đào tạo (🎓) đi kèm, không
   thay được người đứng ca. Máy chủ cũ chưa có filled thì đếm hết. */
const soNguoi = s => (s.filled != null ? s.filled : s.assigned.length);
const ngayDMY = d => d ? d.slice(8, 10) + '/' + d.slice(5, 7) + '/' + d.slice(0, 4) : '';
/* "1 năm 3 tháng" từ số tháng tròn. */
const soThangChu = m => {
  if (m == null || m < 0) return '';
  if (m < 1) return 'chưa tới 1 tháng';
  const y = Math.floor(m / 12); m %= 12;
  return [y ? y + ' năm' : '', m ? m + ' tháng' : ''].filter(Boolean).join(' ');
};

/* "7.5" giờ đọc khó hơn "7g30" khi nói chuyện lương. */
const gio = h => {
  const m = Math.round((h || 0) * 60);
  return m < 60 ? m + ' phút' : Math.floor(m/60) + 'g' + (m%60 ? String(m%60).padStart(2,'0') : '');
};

/* Cờ của một ca, nói bằng tiếng người. */
const TEN_CO = {FAR_AWAY: 'ở xa quán', NO_CLOCK_OUT: 'quên chấm ra', TOO_LONG: 'ca dài bất thường',
                OUT_LATE: 'ra trễ hơn giờ hết ca', EDITED: 'đã sửa giờ'};
const tenCo = ds => (ds || []).map(f => TEN_CO[f] || f).join(', ');

/* Thẻ "Giờ theo bộ phận" trong bảng công một người.

   Người làm cả gym lẫn barber thì hai bên hai hệ số, nên tổng giờ nhân một
   con số là trả sai. Bảng này là chỗ khai hệ số của từng bên — ngay cạnh
   số giờ của bên đó, để nhìn phát biết mình đang đặt giá cho việc gì.

   Nhân viên xem bảng của chính mình thì chỉ thấy GIỜ: máy chủ không gửi
   hệ số lẫn tiền xuống, nên ở đây không có gì để giấu cả. */
/* Đếm BUỔI, không đếm dòng. Người nhận cả gym lẫn barber cho một buổi thì
   có hai dòng, nhưng họ vẫn chỉ đi làm một buổi — hiện "12 buổi" cho sáu
   buổi đăng ký là nói sai với chính người vừa bấm. */
function demBuoi(chosen){
  return new Set((chosen || []).map(k => k.split('|').slice(0, 2).join('|'))).size;
}

function bangBoPhan(d, suaDuoc, tienVN){
  const ds = d.departments || [];
  /* Một dòng duy nhất và không có giờ nào thì chẳng nói thêm được gì. */
  if (!ds.length || (ds.length === 1 && !ds[0].hours && !suaDuoc)) return '';

  const dong = b => `<div class="item">
    <div class="grow">
      <b>${b.color ? `<span class="dot" style="background:${esc(b.color)}"></span> ` : ''}${esc(b.name)}</b>
      ${b.id === 0 && b.hours && suaDuoc
        ? '<div class="dim" style="color:var(--warn)">ca chưa ghi bộ phận — bấm ✎ ở dòng ngày để bổ sung</div>'
        : ''}
    </div>
    <span class="badge${b.hours ? ' on' : ''}">${gio(b.hours)}</span>
    ${suaDuoc ? `<span class="hsô">
        <input class="rateinp bprate" inputmode="decimal" data-bp="${b.id}"
               placeholder="đặt" value="${b.rate ? tienVN(b.rate) : ''}"
               title="${b.own ? 'hệ số riêng của bên này' : 'đang lấy hệ số chung'}">
        ${b.id > 0 && !b.own && b.rate ? '<i class="chung">chung</i>' : ''}
      </span>
      <span class="dim tienbp">${b.pay ? tienVN(b.pay) : ''}</span>` : ''}
  </div>`;

  return `<div class="card grp" style="margin-bottom:12px">
    <div class="row grphead">
      <div class="grow"><b>Giờ theo bộ phận</b></div>
      ${suaDuoc ? '<span class="dim">hệ số</span>' : ''}
    </div>
    <div class="list">${ds.map(dong).join('')}</div>
    ${suaDuoc ? `<p class="dim" style="padding:10px 14px;margin:0">
      Để trống là dùng hệ số chung. Gõ số vào một bên là đặt riêng cho bên đó.</p>` : ''}
  </div>`;
}

const Views = {

/* ---------------- đăng nhập ---------------- */
login(){
  return `<div class="login">
    <div class="logo">🏋</div>
    <h1>Vĩnh Tường Gym</h1>
    <form id="loginForm">
      <div class="field">
        <label>Số điện thoại</label>
        <input name="phone" type="tel" inputmode="numeric" autocomplete="username"
               placeholder="09xx xxx xxx" required>
      </div>
      <div class="field">
        <label>Mật khẩu</label>
        <input name="password" type="password" autocapitalize="off"
               autocorrect="off" spellcheck="false"
               autocomplete="current-password" placeholder="••••••••" required>
      </div>
      <button class="btn pri" type="submit">Đăng nhập</button>
    </form>
    <p class="dim" style="text-align:center;margin-top:18px">
      Quên mật khẩu thì nhắn quản lý đặt lại giúp.</p>
    <details class="card quayma">
      <summary>🖥 Máy quầy bị đăng xuất? Vào lại bằng mã</summary>
      <p class="dim" style="margin:8px 0 10px">Nhắn chủ / quản lý: trên điện thoại mở <b>Thêm → Nhân viên → Máy quầy</b>,
        bấm <b>Tạo mã đăng nhập</b>, rồi gõ 6 số đó vào đây.</p>
      <form id="quayMaForm" class="row" style="gap:8px">
        <input name="code" class="grow" inputmode="numeric" maxlength="6" autocomplete="one-time-code" placeholder="6 số" required>
        <button class="btn pri" type="submit" style="width:auto">Vào</button>
      </form>
    </details>
  </div>`;
},

/* Nhắc ngay trên màn chấm công: ca nào quên bấm Ra ca thì tự báo giờ về
   thật, quản lý duyệt là tính công — khỏi nhắn qua nhắn lại. */
quenChamRa(ds){
  if (!ds || !ds.length) return '';
  return `<div class="card plcanh quenra" style="display:block">
    <b style="color:var(--warn)">⚠ Bạn quên chấm ra ${ds.length > 1 ? ds.length + ' ca' : 'một ca'}</b>
    ${ds.map(c => `<div class="quendong">
      <div><b>Ngày ${esc(c.date.slice(8, 10) + '/' + c.date.slice(5, 7))}</b> · vào ${esc(c.in)}
        <div class="dim">${c.kind === 'long' ? `máy đang ghi ${String(c.hours).replace('.', ',')} giờ (sai) — sẽ được sửa lại`
          : 'máy đang ghi <b>0 giờ</b> — chưa được tính công'}${c.claim ? ` · đã báo về lúc <b>${esc(c.claim)}</b>, chờ quản lý duyệt` : ''}</div></div>
      <div class="row" style="gap:6px;margin-top:6px">
        <input type="time" class="quengio" value="${esc(c.claim || '')}" aria-label="Giờ về thật">
        <button class="btn nho" data-act="forgotClaim" data-id="${c.id}">${c.claim ? 'Báo lại' : 'Báo giờ về'}</button>
      </div></div>`).join('')}
    <div class="dim" style="margin-top:8px">Điền giờ bạn về thật hôm đó rồi bấm báo. Lần sau nhớ bấm <b>RA CA</b> trước khi về nhé.</div>
  </div>`;
},

/* ---------------- màn hình chính của nhân viên ---------------- */
/* Chỉ một nút. Mở app lên là biết phải làm gì, không cần đọc gì thêm. */
home(st, boPhan, f){
  const inShift = st.in_shift;
  const dsBp    = st.departments || [];

  /* Người làm được nhiều bên phải nói rõ hôm nay trực bên nào — cuối tháng
     mỗi bên một hệ số, không tách ra thì trả bằng con số nào cũng sai.
     Người chỉ làm một bên không thấy phần này, máy chủ tự điền cho họ. */
  const chonBp = (!inShift && dsBp.length > 1) ? `
    <div style="margin-bottom:16px">
      <div class="dim" style="margin-bottom:6px">Hôm nay trực bên nào?</div>
      <div class="slots">
        ${dsBp.map(d => `<button class="slot${d.id === boPhan ? ' on' : ''}"
           data-act="pickBp" data-id="${d.id}">${esc(d.name)}</button>`).join('')}
      </div>
    </div>` : '';

  const chuaChon = !inShift && dsBp.length > 1 && !boPhan;

  return `<div class="wrap">
    <div class="row" style="margin-bottom:20px">
      <div class="grow">
        <h2>Chào ${esc(API.user.name)}</h2>
        <div class="dim">${inShift
          ? 'Đang trong ca từ ' + esc(st.since_time)
            + (st.department ? ' · ' + esc(st.department) : '')
          : 'Chưa vào ca hôm nay'}</div>
      </div>
      <button class="badge" data-act="logout">Thoát</button>
    </div>

    ${Views.quenChamRa(st.forgot)}

    ${chonBp}

    ${f ? Views.quyTrinh(st, f, chuaChon) : `<button class="punch ${inShift ? 'out' : ''}" data-act="punch"
            ${chuaChon ? 'disabled' : ''}>
      ${inShift ? 'RA CA' : 'VÀO CA'}
      <small>${inShift ? 'đã làm ' + gio(st.today_open_hours)
                       : (chuaChon ? 'chọn bên ở trên đã' : 'bấm để bắt đầu')}</small>
    </button>`}

    <div class="stats" style="margin-top:22px">
      <div class="stat">
        <div class="n">${gio(st.week_hours)}</div>
        <div class="l">Tuần này</div>
      </div>
      <div class="stat">
        <div class="n">${inShift ? gio(st.today_open_hours) : '—'}</div>
        <div class="l">Ca đang mở</div>
      </div>
    </div>
  </div>`;
},

/* ---------------- nhập mã ---------------- */
/* Hiện ra sau khi bấm nút to. Bàn phím số bật sẵn, đủ 6 số là tự gửi —
   không phải với tay bấm thêm nút xác nhận. */
punch(inShift, mode){
  const tieuDe = inShift ? 'Ra ca' : 'Vào ca';

  /* Chế độ định vị: không có gì để gõ. Mở màn hình ra là app tự đo vị trí
     rồi gửi — nhân viên chỉ nhìn, không thao tác. */
  if (mode === 'gps') return `<div class="wrap">
    <div class="row" style="margin-bottom:18px">
      <button class="badge" data-act="back">‹ Quay lại</button>
    </div>
    <h2>${tieuDe}</h2>
    <div class="card" style="text-align:center;padding:34px 18px" id="gpsBox">
      <div style="font-size:40px;margin-bottom:10px">📍</div>
      <b id="gpsMsg">Đang xác định vị trí…</b>
      <p class="dim" id="gpsSub" style="margin:8px 0 0">
        Giữ máy ở chỗ thoáng, việc này mất vài giây.</p>
    </div>
    <button class="btn" data-act="retryGps" id="retryGps" hidden>Thử lại</button>
  </div>`;

  return `<div class="wrap">
    <div class="row" style="margin-bottom:18px">
      <button class="badge" data-act="back">‹ Quay lại</button>
    </div>
    <h2>${tieuDe}</h2>
    <p class="muted" style="margin:4px 0 20px">
      Nhập 6 số đang hiện trên màn hình ở quầy.</p>

    <input class="codebox" id="code" type="text" inputmode="numeric"
           maxlength="6" placeholder="——————" autocomplete="off" autofocus>

    <button class="btn pri" id="submitCode" style="margin-top:16px" disabled>
      Xác nhận</button>
    <p class="dim" style="text-align:center;margin-top:14px">
      Mã đổi 30 giây một lần. Gõ sai thì nhìn lại màn hình quầy rồi gõ lại.</p>
  </div>`;
},

/* ---------------- cài đặt ---------------- */
settings(s){
  const chon = (v, nhan, mo) =>
    `<label class="pick${s.punch_mode===v?' on':''}">
       <input type="radio" name="mode" value="${v}" ${s.punch_mode===v?'checked':''}>
       <div><b>${nhan}</b><div class="dim">${mo}</div></div>
     </label>`;

  return `<div class="wrap">
    <h2>Cài đặt</h2>
    <p class="dim" style="margin:2px 0 14px">Cách nhân viên được phép chấm công</p>

    <div class="card">
      ${chon('gps','Chỉ định vị',
             'Đứng trong bán kính quán là chấm được. Không cần ai trực màn hình.')}
      ${chon('code','Chỉ mã 6 số',
             'Gõ mã hiện trên màn hình ở quầy. Không cần bật định vị.')}
      ${chon('both','Cả hai',
             'Vừa phải có mặt trong bán kính, vừa phải gõ mã. Chặt nhất.')}
    </div>

    <div class="card" id="gpsSettings" ${s.punch_mode==='code'?'hidden':''}>
      <h3>Vị trí quán</h3>
      <p class="dim" style="margin:-4px 0 12px">
        ${s.shop_lat
          ? 'Đã đặt: ' + Number(s.shop_lat).toFixed(5) + ', ' + Number(s.shop_lng).toFixed(5)
          : '<span style="color:var(--warn)">Chưa đặt — nhân viên chưa chấm công được.</span>'}
      </p>
      <button class="btn" data-act="getShopPos">
        ${s.shop_lat ? 'Đặt lại theo vị trí hiện tại' : 'Lấy vị trí hiện tại'}</button>
      <p class="dim" style="margin:10px 0 0">Bấm khi bạn đang đứng tại quán.</p>

      <div class="field" style="margin-top:16px">
        <label>Bán kính cho phép</label>
        <select id="radius">
          ${[50,100,150,200,300,500].map(r =>
            `<option value="${r}"${s.shop_radius_m===r?' selected':''}>${r}m</option>`).join('')}
        </select>
      </div>
      <p class="dim">GPS trong nhà thường lệch 20–50m, nên đặt dưới 100m dễ chặn nhầm
        người đang đứng ngay trong quán.</p>
    </div>

    <div class="card" id="kioskSettings" ${s.punch_mode==='gps'?'hidden':''}>
      <h3>Màn hình ở quầy</h3>
      <p class="dim" style="margin:-4px 0 12px">
        Cấp cho máy đặt ở quầy một đường dẫn riêng. Mở một lần trên máy đó,
        từ đó nó tự hiện mã mãi mãi — bạn không cần đăng nhập giúp nữa.</p>
      <button class="btn" data-act="kioskLink">
        ${s.has_kiosk ? 'Cấp đường dẫn mới' : 'Tạo đường dẫn cho máy quầy'}</button>
      ${s.has_kiosk ? `<p class="dim" style="margin:10px 0 0">
        Đã cấp một đường dẫn. Cấp mới sẽ làm đường dẫn cũ hết hiệu lực —
        dùng khi máy quầy bị mất hoặc thanh lý.</p>` : ''}
    </div>

    <button class="btn pri" data-act="saveSettings">Lưu</button>
  </div>`;
},

/* ---------------- bảng công của tôi ---------------- */
me(data){
  const rows = data.rows.length ? data.rows.map(r => `
    <div class="item">
      <div class="grow">
        <b>${esc(r.date.slice(8) + '/' + r.date.slice(5,7))}</b>
        <span class="dim"> ${esc(r.in)}${r.out ? ' → ' + esc(r.out) : ' → đang mở'}</span>
      </div>
      ${r.flags.length ? '<span class="badge warn">!</span>' : ''}
      <span class="badge">${r.out ? gio(r.hours) : '…'}</span>
    </div>`).join('')
    : '<div class="item"><span class="muted">Tháng này chưa có ca nào.</span></div>';

  return `<div class="wrap">
    <h2>Công của tôi</h2>
    <p class="dim" style="margin:2px 0 14px">Tháng ${Number(data.month.slice(5))}/${data.month.slice(0, 4)}</p>
    <div class="stats">
      <div class="stat"><div class="n">${gio(data.total_hours)}</div><div class="l">Tổng giờ</div></div>
      <div class="stat"><div class="n">${data.rows.length}</div><div class="l">Số ca</div></div>
    </div>
    <div class="list">${rows}</div>
  </div>`;
},

/* ---------------- quản lý: hôm nay ---------------- */
today(data, g){
  const rows = data.rows.length ? data.rows.map(r => {
    /* Cờ nào cũng dịch ra tiếng người — "FAR_AWAY" không nói lên điều gì
       lúc đang vội. */
    const canhbao = r.flags.map(f => f === 'FAR_AWAY' ? `cách quán ${r.in_dist_m}m` : TEN_CO[f] || f);

    /* Bấm vào là mở thẳng màn sửa giờ của đúng người, đúng ngày. Danh sách
       cờ nằm ngay đây, nên chỗ nhìn thấy lỗi cũng phải là chỗ sửa được. */
    return `<button class="item" style="width:100%;text-align:left"
              data-act="empDay" data-emp="${r.employee_id}" data-date="${esc(data.date)}">
      <div class="grow">
        <b>${esc(r.employee)}</b>
        ${r.department ? `<span class="dim"> · ${esc(r.department)}</span>` : ''}
        <div class="dim">${esc(r.in)}${r.out ? ' → ' + esc(r.out) : ''}
          ${canhbao.length ? '· <span style="color:var(--warn)">' + esc(canhbao.join(', ')) + '</span>' : ''}
        </div>
      </div>
      ${r.in_shift
        ? '<span class="badge on">đang làm</span>'
        : `<span class="badge">${gio(r.hours)}</span>`}
      <span class="dim">›</span>
    </button>`;
  }).join('')
  : '<div class="item"><span class="muted">Chưa ai chấm công hôm nay.</span></div>';

  const dangLam = data.rows.filter(r => r.in_shift).length;
  /* "Đã sửa giờ" không phải việc cần làm — quản lý sửa xong rồi. Đếm nó
     vào đây thì số cảnh báo không bao giờ về 0 và người ta thôi nhìn nó. */
  const xem     = data.review || [];
  const coCo    = xem.length + data.rows.filter(r => r.flags.some(f => f !== 'EDITED') && !xem.some(x => x.id === r.id)).length;

  return `<div class="wrap">
    <h2>Hôm nay</h2>
    <p class="dim" style="margin:2px 0 14px">${['Chủ nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'][new Date(data.date + 'T00:00:00').getDay()]}, ${esc(data.date.slice(8, 10) + '/' + data.date.slice(5, 7) + '/' + data.date.slice(0, 4))}</p>
    ${g ? Views.gymToday(g) : ''}
    <div class="stats">
      <div class="stat"><div class="n">${dangLam}</div><div class="l">Đang trong ca</div></div>
      <div class="stat"><div class="n"${coCo ? ' style="color:var(--warn)"' : ''}>${coCo}</div>
           <div class="l">Cần xem lại</div></div>
    </div>
    ${data.sotay_hoi ? `<button class="item" style="width:100%;text-align:left;margin-bottom:10px;border-color:var(--acc)" data-act="tab" data-id="soTay">
      <div class="grow"><b>💬 ${data.sotay_hoi} câu hỏi / góp ý của nhân viên</b><div class="dim">bấm để trả lời trong Sổ tay</div></div><span class="dim">›</span></button>` : ''}
    ${(data.bh_sap_het || []).length ? `<div class="card bhnhac">
      <b>🔧 Bảo hành sắp hết — kiểm tra máy trước khi hết hạn</b>
      <div class="list" style="margin-top:8px">${data.bh_sap_het.map(b => `<button class="item" style="width:100%;text-align:left" data-act="bhXem" data-id="${b.id}">
        <div class="grow"><b>${esc(b.device)}</b><div class="dim">hết ngày ${esc(ngayDMY(b.until))}${b.vendor ? ' · ' + esc(b.vendor) : ''}</div></div><span class="dim">›</span></button>`).join('')}</div></div>` : ''}
    ${data.loi_moi ? `<button class="item loimoi" style="width:100%;text-align:left;margin-bottom:10px" data-act="tab" data-id="loiLog">
      <div class="grow"><b>🩺 ${data.loi_moi} lỗi mới trên app</b><div class="dim">bấm để xem — chụp gửi người sửa</div></div><span class="dim">›</span></button>` : ''}
    ${xem.length ? `<div class="card plcanh" style="display:block;padding:12px 14px">
      <b style="color:var(--warn)">⚠ ${xem.length} ca cần xem lại giờ</b>
      <div class="list" style="margin-top:8px">${xem.map(c => `<div class="item xemca">
        <div class="grow"><b>${esc(c.employee)}</b> <span class="dim">· ${esc(c.date.slice(8, 10) + '/' + c.date.slice(5, 7))} · vào ${esc(c.in)}</span>
          <div class="dim">${c.kind === 'late' ? `bấm ra lúc <b>${esc(c.out)}</b> (${gio(c.hours)}) — trễ hơn 1 tiếng so với giờ hết ca. Ở lại làm thật, hay về rồi mới nhớ bấm?`
            : (c.kind === 'long' ? `đang ghi ${String(c.hours).replace('.', ',')} giờ — quên chấm ra, hôm sau mới bấm` : 'quên chấm ra — máy tự đóng 0 giờ')
              + (c.claim ? ` · <span style="color:var(--ok)">nhân viên báo về <b>${esc(c.claim)}</b> (${gio(c.claim_hours)})</span>` : ' · nhân viên chưa báo giờ về')}</div></div>
        ${c.kind === 'late' ? `<button class="btn pri nho" data-act="attOk" data-id="${c.id}">Làm thật</button>`
          : c.claim ? `<button class="btn pri nho" data-act="forgotApprove" data-id="${c.id}">Duyệt</button>` : ''}
        <button class="btn ghost nho" data-act="empDay" data-emp="${c.employee_id}" data-date="${esc(c.date)}">Sửa giờ</button>
      </div>`).join('')}</div></div>` : ''}
    <div class="list">${rows}</div>
    ${data.ngoai_luong && data.ngoai_luong.sp ? `<button class="item motdong" data-act="nlHomNay">
      <span class="grow">🧴 <b>Ghi việc ngoài luồng hôm nay</b> <span class="dim">${data.ngoai_luong.n ? `· đã ghi ${data.ngoai_luong.n}` : '· chưa ghi ai'}</span></span><span class="dim">›</span></button>` : ''}
    <button class="btn ghost" data-act="kiosk" style="margin-top:14px">
      Mở màn hình mã cho quầy</button>
  </div>`;
},

/* ---------------- bảng công một người, theo ngày ---------------- */

/* Dựng đúng dạng bảng đang dùng: mỗi ngày một dòng, ngày nghỉ vẫn để dòng
   trống cho đủ tháng — nhìn phát thấy hôm nào không đi làm, khỏi dò. */
employeeSheet(d, dsNhanVien){
  const tienVN = n => n.toLocaleString('vi-VN', {maximumFractionDigits: 1});

  /* Quản lý và chủ được sửa giờ; nhân viên thì không thấy cột này. */
  const suaDuoc = API.isManager();

  const hang = d.rows.map(r => {
    const nghi = !r.in;
    const loi = r.flags.filter(f => f !== 'EDITED');
    const canhBao = loi.length ? ` <span class="badge warn" title="${esc(tenCo(r.flags))}">!</span>`
      : r.flags.length ? ' <span class="dim" title="đã sửa giờ">✎</span>' : '';

    return `<tr class="${nghi ? 'nghi' : ''}">
      <th>Ngày ${r.day}</th>
      <td class="num">${r.in || ''}</td>
      <td class="num">${r.out || (r.open ? '<i>đang làm</i>' : '')}</td>
      <td class="num">${r.hours ? r.hours.toFixed(1).replace('.', ',') : ''}${canhBao}</td>
      <td class="ghichu">${!r.ids.length ? ''
        : suaDuoc
          ? `<button class="notebtn" data-act="attDay" data-day="${r.day}"
               >${r.note ? esc(r.note) : '+'}</button>`
          : esc(r.note)}</td>
      ${suaDuoc ? `<td class="sua"><button class="suabtn" data-act="attDay"
           data-day="${r.day}" title="Sửa giờ ngày ${r.day}">${r.in ? '✎' : '+'}</button></td>` : ''}
    </tr>`;
  }).join('');

  return `<div class="wrap wide">
    <div class="row" style="margin-bottom:12px">
      <div class="grow"><h2>Bảng công</h2></div>
      <input type="month" id="month" value="${esc(d.month)}"
             style="padding:8px;border-radius:10px;background:var(--bg3);border:1px solid var(--line)">
    </div>

    ${dsNhanVien ? `<div class="chips">
      ${dsNhanVien.map(e => `<button class="chip${e.id===d.employee.id?' on':''}"
         data-act="pickEmp" data-id="${e.id}">${esc(e.name)}</button>`).join('')}
    </div>` : ''}

    <!-- Tên và tổng giờ để ngoài bảng: bảng phải cuộn ngang, mà hai thứ
         này thì lúc nào cũng cần thấy. -->
    <div class="card hscard">
      <div class="grow"><b>${esc(d.employee.name)}</b>
        <div class="dim">${d.work_days} ngày làm trong tháng</div></div>
      <div style="text-align:right">
        <div class="dim">Tổng giờ</div>
        <b style="font-size:17px">${tienVN(d.total_hours)}</b>
      </div>
    </div>

    ${bangBoPhan(d, suaDuoc, tienVN)}

    <div class="tblwrap">
      <table class="cong">
        <thead>
          <tr><th></th><th>Giờ vào</th><th>Giờ ra</th><th>Số giờ làm</th><th>Ghi chú</th>
              ${suaDuoc ? '<th>Sửa</th>' : ''}</tr>
        </thead>
        <tbody>${hang}</tbody>
        <tfoot>
          <tr><th colspan="3">Tổng giờ</th>
              <td class="num tong">${tienVN(d.total_hours)}</td><td></td>
              ${suaDuoc ? '<td></td>' : ''}</tr>
          ${d.total_pay !== null ? `<tr><th colspan="3">Thành tiền</th>
              <td class="num tong tien">${tienVN(d.total_pay)}</td><td></td>
              ${suaDuoc ? '<td></td>' : ''}</tr>` : ''}
        </tfoot>
      </table>
    </div>

    ${Views.ngoaiLuongThang(d.side, d.total_pay !== null)}

    <div class="row" style="margin-top:12px;gap:8px">
      <button class="btn ghost" data-act="csvEmp">Tải file CSV</button>
      ${suaDuoc ? `<button class="btn ghost" data-act="tab" data-id="timesheet"
         >‹ Cả quán</button>` : ''}
    </div>
  </div>`;
},

/* Việc ngoài luồng trong tháng, ngay dưới bảng công: ngày nào đạt mốc nào,
   mỗi giờ thêm bao nhiêu — người làm tự thấy, khỏi phải đi hỏi. */
ngoaiLuongThang(ds, quanLy){
  if (!ds || !ds.length) return '';
  const so = n => (n || 0).toLocaleString('vi-VN', {maximumFractionDigits: 1});
  return `<h3 class="muc">🧴 Việc ngoài luồng <span class="dim">· cộng thêm ${tienLuong(ds.reduce((s, j) => s + j.amount, 0))}</span></h3>
    <div class="list">${ds.map(j => `<div class="item">
      <div class="grow"><b>${ngayDMY(j.date).slice(0, 5)}</b> · ${esc(j.product)} mốc ${so(j.tier_n)} ${esc(j.unit)}
        <div class="dim">+${so(j.rate)}k/giờ × ${so(j.hours)} giờ</div></div>
      <b style="color:var(--ok);white-space:nowrap">${tienLuong(j.amount)}</b></div>`).join('')}</div>
    <p class="dim" style="margin-top:6px">${quanLy ? 'Chưa nằm trong “Thành tiền” ở trên; tự vào bảng lương thành một dòng riêng.' : 'Tự cộng vào bảng lương cuối tháng.'}</p>`;
},

/* ---------------- quản lý: sửa công một ngày ---------------- */

/* Nhân viên về mà quên bấm "Ra ca", hoặc quên bấm cả lúc vào — chuyện xảy
   ra hàng tuần. Không có màn hình này thì cách duy nhất là sửa thẳng vào
   cơ sở dữ liệu, tức là không ai sửa được.

   Sửa xong hệ thống vẫn gắn cờ "đã sửa giờ" và ghi lại giá trị cũ. Đó là
   chỗ khác Google Sheet: sửa thì được, nhưng sửa lén thì không. */
attEdit(d){
  const ngay = d.date.slice(8) + '/' + d.date.slice(5, 7) + '/' + d.date.slice(0, 4);
  const dsBp = d.departments || [];

  const ca = (r, i) => `
    <div class="card ca" data-ca="${r.id || 0}">
      <div class="row" style="margin-bottom:10px">
        <b class="grow">${r.id ? 'Ca ' + (i + 1) : 'Thêm ca mới'}</b>
        ${r.flags && r.flags.length
          ? `<span class="badge warn">${esc(tenCo(r.flags))}</span>` : ''}
      </div>
      <div class="hai">
        <div class="field" style="margin:0">
          <label>Giờ vào</label>
          <input class="cin" type="time" value="${esc(r.in || '')}">
        </div>
        <div class="field" style="margin:0">
          <label>Giờ ra <span class="dim">— trống = chưa ra</span></label>
          <input class="cout" type="time" value="${esc(r.out || '')}">
        </div>
      </div>
      <div class="cgio"></div>
      ${dsBp.length === 1 ? `<input class="cbp" type="hidden" value="${dsBp[0].id}">`
        : dsBp.length ? `<div class="field" style="margin:10px 0 0">
        <label>Bộ phận <span class="dim">— để tính đúng hệ số của bên đó</span></label>
        <select class="cbp">
          <option value="0">— chưa ghi —</option>
          ${dsBp.map(b => `<option value="${b.id}"${b.id === (r.department_id || 0) ? ' selected' : ''}
             >${esc(b.name)}</option>`).join('')}
        </select>
      </div>` : ''}
      <div class="field" style="margin:10px 0 0">
        <label>Ghi chú</label>
        <input class="cnote" type="text" value="${esc(r.note || '')}"
               placeholder="vd: quên chấm ra, đã hỏi lại">
      </div>
      <div class="row" style="margin-top:10px;gap:8px">
        <button class="btn pri" data-act="attSave" data-id="${r.id || 0}"
          >${r.id ? 'Lưu ca này' : 'Thêm ca'}</button>
        ${r.id ? `<button class="btn ghost" data-act="attDel" data-id="${r.id}"
             style="max-width:110px">Xoá</button>` : ''}
      </div>
    </div>`;

  return `<div class="wrap">
    <button class="lui" data-act="tab" data-id="${d.ve === 'today' ? 'today">‹ Hôm nay' : 'me">‹ Bảng công'}</button>
    <h2>Sửa công</h2>
    <p class="dim" style="margin:2px 0 14px">${esc(d.employee.name)} · ngày ${ngay}</p>

    ${d.rows.map(ca).join('')}
    ${ca({}, 0)}

    <p class="dim" style="margin-top:14px">
      Giờ ra sớm hơn giờ vào thì hiểu là ca đêm, tính sang hôm sau.
      Mọi lần sửa đều được ghi lại: sửa gì, ai sửa, lúc nào.</p>
  </div>`;
},

/* ---------------- quản lý: bảng công tháng ---------------- */

/* Chia thành từng thẻ theo bộ phận. Cả quán mười mấy người xếp thành một
   danh sách dài thì lúc cần biết "barber tháng này bao nhiêu giờ" phải tự
   nhặt tên ra mà cộng. Mỗi người chỉ nằm ở đúng một thẻ — bộ phận chính —
   nên cộng tổng các thẻ đúng bằng tổng quán.

   Bấm vào một người là mở thẳng bảng công theo ngày của người đó, giống hệt
   mục "Công của tôi". */
timesheet(data){
  const nguoi = r => `
    <button class="item" style="width:100%;text-align:left"
            data-act="empSheet" data-id="${r.employee_id}">
      <div class="grow">
        <b>${esc(r.name)}</b>${r.nghi ? ' <span class="badge bad">đã nghỉ</span>' : ''}
        <div class="dim">${r.shifts ? r.shifts + ' ca' : 'chưa có ca nào'}${
          r.flagged ? ' · <span style="color:var(--warn)">' + r.flagged + ' ca cần xem lại</span>' : ''}</div>
      </div>
      <span class="badge${r.hours ? ' on' : ''}">${gio(r.hours)}</span>
      <span class="dim">›</span>
    </button>`;

  const the = g => `
    <div class="card grp">
      <div class="row grphead">
        <span class="dot" style="background:${esc(g.color || 'var(--tx3)')}"></span>
        <div class="grow"><b>${esc(g.name)}</b>
          <div class="dim">${g.rows.length} người · ${g.shifts} ca</div></div>
        <span class="badge${g.hours ? ' on' : ''}">${gio(g.hours)}</span>
      </div>
      <div class="list">${g.rows.map(nguoi).join('')}</div>
    </div>`;

  const tong  = data.rows.reduce((s, r) => s + r.hours, 0);
  const soCo  = data.rows.reduce((s, r) => s + r.flagged, 0);
  const nhom  = (data.groups || []).filter(g => g.rows.length);

  return `<div class="wrap wide">
    <div class="row" style="margin-bottom:14px">
      <div class="grow"><h2>Bảng công cả quán</h2>
        <div class="dim">Tháng ${Number(data.month.slice(5))}/${data.month.slice(0, 4)}</div></div>
      <input type="month" id="month" value="${esc(data.month)}"
             style="padding:8px;border-radius:10px;background:var(--bg3);border:1px solid var(--line)">
    </div>

    <div class="stats">
      <div class="stat"><div class="n">${gio(tong)}</div><div class="l">Tổng giờ cả quán</div></div>
      <div class="stat"><div class="n"${soCo ? ' style="color:var(--warn)"' : ''}>${soCo}</div>
           <div class="l">Ca cần xem lại</div></div>
    </div>

    <div class="grps">${nhom.map(the).join('')}</div>

    <button class="btn ghost" data-act="csv" style="margin-top:14px">Tải file CSV</button>
  </div>`;
},

/* ---------------- quản lý: nhân viên ---------------- */
staff(rows, depts){
  const tenBp = {}; depts.forEach(d => tenBp[d.id] = d.name);

  const list = rows.map(r => `
    <button class="item" style="width:100%;text-align:left" data-act="editEmp" data-id="${r.id}">
      <div class="grow">
        <b>${esc(r.name)}</b>${r.role !== 'staff' ? ` <span class="badge">${esc({manager: 'Quản lý', owner: 'Chủ', counter: '🖥 Máy quầy'}[r.role] || r.role)}</span>` : ''}
        ${r.training ? ` <span class="badge dt">🎓 Đào tạo · ${r.buoi_dao_tao} buổi</span>`
          : r.level >= 0 ? ` <span class="badge on">Level ${r.level}</span>` : ''}
        <div class="dim">${esc(r.phone)}
          ${r.rate ? ' · hệ số ' + r.rate : ''}${r.level >= 0
            ? ` · chính thức ${soThangChu(r.months)}${r.level_tn ? ' · thâm niên +' + tienLuong(r.level_tn) + '/giờ' : ''}`
            : (r.seniority ? ' · thâm niên +' + tienLuong(r.seniority) + '/giờ' : '')}
          ${r.devices ? ` · <span class="${r.role === 'counter' && r.devices > 1 ? 'mayla' : ''}">📱 ${r.devices} thiết bị</span>` : ''}</div>
        <div class="slots" style="margin-top:5px">
          ${r.departments.length
            ? r.departments.map(id => `<span class="slot done">${esc(tenBp[id] || '?')}</span>`).join('')
            : '<span class="dim">mọi bộ phận</span>'}
        </div>
      </div>
      ${r.active ? '<span class="dim">›</span>' : '<span class="badge bad">đã nghỉ</span>'}
    </button>`).join('');

  return `<div class="wrap">
    <h2>Nhân viên</h2>
    <p class="dim" style="margin:2px 0 14px">${rows.filter(r=>r.active).length} người đang làm</p>
    <div class="list">${list}</div>
    <button class="btn pri" data-act="editEmp" data-id="0" style="margin-top:14px">
      + Thêm nhân viên</button>
    <p class="dim" style="margin-top:10px">
      Người chưa gán bộ phận nào thì xếp được vào mọi bộ phận.</p>
  </div>`;
},

mayDs(rows, quay){
  if (!rows.length) return '<span class="dim">Không có thiết bị nào đang đăng nhập.</span>';
  return `<div class="list">${rows.map(r => `<div class="item maydong">
      <span style="font-size:20px">${laMayTinh(r.ua) ? '💻' : '📱'}</span>
      <div class="grow"><b>${esc(tenMay(r.ua))}</b>${r.me ? ' <span class="badge on">máy này</span>' : ''}
        ${quay && !laMayTinh(r.ua) ? ' <span class="badge bad">không phải máy tính</span>' : ''}
        <div class="dim">vào ${ngayGio(r.created_at)}${r.via === 'code' ? ' bằng mã' : ''} · dùng lần cuối ${ngayGio(r.last_seen)}${r.ip ? ' · mạng ' + esc(r.ip) : ''}</div></div>
      ${r.me ? '' : `<button class="btn ghost nho" data-act="mayDa" data-sid="${r.sid}" style="color:var(--bad)">Đăng xuất</button>`}
    </div>`).join('')}</div>
    ${rows.filter(r => !r.me).length > 1 ? '<button class="btn ghost nho" data-act="mayDa" data-sid="all" style="margin-top:8px;color:var(--bad)">Đăng xuất hết các thiết bị này</button>' : ''}`;
},

/* Thẻ hợp đồng trong form Nhân viên: đang đào tạo hay chính thức, ngày bắt
   đầu chính thức (mốc Level), giữ Level khi đánh giá chưa đạt. */
hopDongNv(e){
  const moi = !e.id;
  const dt  = moi ? true : !!e.training;          // người mới mặc định vào đào tạo
  return `<div class="card hdnv">
    <h3 style="margin:0 0 8px">Hợp đồng · Level</h3>
    <div class="ptgat" style="margin-bottom:10px">
      <label class="${dt ? 'on' : ''}"><input type="radio" name="training" value="1" ${dt ? 'checked' : ''} hidden>🎓 Đang đào tạo</label>
      <label class="${dt ? '' : 'on'}"><input type="radio" name="training" value="0" ${dt ? '' : 'checked'} hidden>✅ Chính thức</label>
    </div>
    <div class="hddt"${dt ? '' : ' hidden'}>
      <p class="dim" style="margin:0 0 8px">Đang học quy trình (HĐ Điều 3: 3–6 buổi): vẫn chấm công, đăng ký ca như thường;
        máy xếp ca <b>không</b> xếp người này lấp chỗ (đi kèm người chính thức), giờ công <b>không tính thù lao</b>.
        ${e.id ? `Đã đi <b>${e.buoi_dao_tao || 0}</b> buổi.` : ''}</p>
      ${e.id && e.training ? `<button type="button" class="btn pri" data-act="empChinhThuc" data-id="${e.id}">✅ Chuyển chính thức từ hôm nay</button>
        <p class="dim" style="margin:6px 0 0">Muốn lấy ngày khác thì chọn ✅ Chính thức ở trên rồi điền ngày.</p>` : ''}
    </div>
    <div class="hdct"${dt ? ' hidden' : ''}>
      <div class="field" style="margin-bottom:8px">
        <label>Ngày bắt đầu nhận khoán chính thức</label>
        <input name="start_date" type="date" value="${esc(e.start_date || '')}">
      </div>
      ${e.start_date ? `<p class="dim" style="margin:0 0 8px">Đã làm <b>${soThangChu(e.months)}</b> → <b>Level ${e.level}</b>
          · thâm niên +${tienLuong(e.level_tn)}/giờ · chuyên cần ${tienLuong(e.level_cc)}/tháng${
          e.level_next ? ` · lên Level kế ngày <b>${ngayDMY(e.level_next)}</b>` : ' · đã Level cao nhất'}${
          e.level_hold >= 0 ? ' <span class="badge warn">đang giữ Level</span>' : ''}</p>` : ''}
      <div class="field" style="margin-bottom:0">
        <label>Xét Level</label>
        <select name="level_hold">
          <option value="-1"${e.level_hold == null || e.level_hold < 0 ? ' selected' : ''}>Tự động theo thời gian làm (đánh giá đạt)</option>
          ${[0, 1, 2].map(i => `<option value="${i}"${e.level_hold === i ? ' selected' : ''}>Giữ ở Level ${i} (đánh giá chưa đạt)</option>`).join('')}
        </select>
      </div>
    </div>
  </div>`;
},

/* Màn hình sửa một người. Cũng dùng luôn cho "thêm mới" — cùng những ô đó,
   khác mỗi chỗ PIN bắt buộc hay không. */
staffEdit(e, depts){
  const moi = !e.id;
  const thuoc = new Set(e.departments || []);

  return `<div class="wrap">
    <div class="row" style="margin-bottom:16px">
      <button class="lui" data-act="tab" data-id="staff">‹ Nhân viên</button>
    </div>
    <h2>${moi ? 'Thêm nhân viên' : esc(e.name)}</h2>

    <form id="empForm">
      <!-- Tên trường KHÔNG được đặt là "id": các ô trong form được truy
           cập qua form.<name>, nên name="id" sẽ che mất thuộc tính id của
           chính thẻ form, và mọi chỗ kiểm tra form.id đều hỏng. -->
      <input type="hidden" name="empId" value="${e.id || 0}">
      <div class="field">
        <label>Tên</label>
        <input name="name" value="${esc(e.name || '')}" required autocomplete="off">
      </div>
      <div class="field">
        <label>Số điện thoại (dùng để đăng nhập)</label>
        <input name="phone" type="tel" inputmode="numeric" value="${esc(e.phone || '')}" required>
      </div>
      <div class="field">
        <label>Mật khẩu ${moi ? '(ít nhất 6 ký tự)' : '— để trống nếu không đổi'}</label>
        <!-- autocapitalize/autocorrect phải tắt: ô này là type="text" để quản
             lý đọc lại được cái mình vừa gõ, mà bàn phím điện thoại thì tự
             viết hoa chữ đầu và tự chèn dấu cách sau gợi ý từ. Đặt
             "matkhau" hoá ra "Matkhau ", rồi nhân viên gõ đúng vẫn không
             vào được, và máy chỉ biết báo "sai mật khẩu". -->
        <input name="password" type="text" autocapitalize="off"
               autocorrect="off" spellcheck="false"
               placeholder="${moi ? 'bắt buộc' : 'không đổi'}" autocomplete="new-password">
      </div>
      <div class="field">
        <label>Hệ số — tiền một giờ công (nghìn đồng)</label>
        <input name="rate" type="text" inputmode="decimal" value="${e.rate || ''}" placeholder="0">
      </div>
      ${Views.hopDongNv(e)}

      <div class="field"${e.start_date || e.training || moi ? ' hidden' : ''} id="tnTay">
        <label>Thâm niên gõ tay — cộng thêm mỗi giờ công (đồng)</label>
        <input name="seniority" type="text" inputmode="numeric" value="${e.seniority ? Math.round(e.seniority * 1000).toLocaleString('vi-VN') : ''}"
               placeholder="ví dụ 2.000" autocomplete="off">
        <p class="dim" style="margin:6px 0 0">Chỉ dùng cho người <b>chưa khai ngày bắt đầu chính thức</b>. Khai ngày ở trên thì
          thâm niên + chuyên cần tự tính theo Level, ô này bỏ qua.${e.created_at
          ? `<br>Tài khoản tạo ngày <b>${new Date(e.created_at * 1000).toLocaleDateString('vi-VN')}</b> · ${thoiGianLam(e.created_at)}.` : ''}</p>
      </div>

      <div class="card">
        <h3>Làm được bộ phận nào</h3>
        <div class="slots">
          ${depts.map(d => `<label class="slot${thuoc.has(d.id) ? ' on' : ''}" data-chip="${d.id}">
             <input type="checkbox" name="dept" value="${d.id}"
                    ${thuoc.has(d.id) ? 'checked' : ''} hidden>${esc(d.name)}</label>`).join('')}
        </div>
        <p class="dim" style="margin:10px 0 0">
          Không chọn gì = xếp được vào mọi bộ phận.</p>
      </div>

      <div class="field">
        <label>Vai trò</label>
        <select name="role">
          <option value="staff"${e.role==='staff'||!e.role?' selected':''}>Nhân viên</option>
          ${API.user && API.user.role === 'owner' || e.role === 'manager' || e.role === 'owner' ? `
          <option value="manager"${e.role==='manager'?' selected':''}>Quản lý</option>
          <option value="owner"${e.role==='owner'?' selected':''}>Chủ</option>` : ''}
          <option value="counter"${e.role==='counter'?' selected':''}>Máy quầy (máy tính ở quầy)</option>
        </select>
        <p class="dim" style="margin:6px 0 0">Máy quầy: đăng nhập trên máy tính ở quầy để bán hàng, nhận ca / chốt ca giúp
          người đang trong ca. Không chấm công, không tính lương, không xem doanh thu.</p>
      </div>

      ${moi ? '' : `<label class="pick${e.active ? ' on' : ''}" style="margin-bottom:12px">
        <input type="checkbox" name="active" ${e.active ? 'checked' : ''}>
        <div><b>Còn đang làm</b>
          <div class="dim">Bỏ tick khi nghỉ việc. Dữ liệu công cũ vẫn giữ nguyên.</div></div>
      </label>`}

      <button class="btn pri" type="submit">${moi ? 'Thêm' : 'Lưu'}</button>
    </form>
    ${moi ? '' : `<div class="card maybox">
        <h3 style="margin:0 0 4px">Thiết bị đang đăng nhập</h3>
        <p class="dim" style="margin:0 0 8px">${e.role === 'counter'
          ? 'Máy quầy chỉ được đăng nhập <b>một thiết bị</b>: đang có máy rồi thì mật khẩu không mở thêm máy khác được; vào bằng mã thì máy cũ tự văng ra.'
          : 'Máy nào lạ (không phải điện thoại / máy tính của người này) thì bấm Đăng xuất để đá ra, rồi đổi mật khẩu.'}</p>
        <div id="mayDs"><span class="dim">Đang tải…</span></div>
      </div>`}
    ${!moi && e.role === 'counter' && e.active ? `<div class="card quaymabox" id="quayMaBox">
        <b>🖥 Máy quầy bị đăng xuất?</b>
        <p class="dim" style="margin:4px 0 10px">Tạo mã 6 số, đọc cho người ở quầy gõ vào màn đăng nhập (mục “Vào lại bằng mã”).
          Mã dùng một lần, hết hạn sau 10 phút — không cần đưa mật khẩu.</p>
        <button class="btn pri" data-act="quayMa" data-id="${e.id}">Tạo mã đăng nhập</button>
      </div>` : ''}
    ${moi || (API.user && e.id === API.user.id) ? '' : `
      <button class="btn ghost" data-act="delEmp" data-id="${e.id}" style="margin-top:18px;color:var(--bad)">Xoá nhân viên</button>
      <p class="dim" style="margin:6px 0 0">Người đã chấm công / bán hàng thì lịch sử (bảng công, biên bản chốt ca, bảng lương cũ)
        vẫn giữ tên họ — chỉ biến khỏi danh sách và không đăng nhập được nữa. Nghỉ tạm thì bỏ tick “Còn đang làm” thay vì xoá.</p>`}
  </div>`;
},

/* ---------------- đổi mật khẩu ---------------- */
doiMatKhau(){
  return `<div class="wrap">
    <div class="row" style="margin-bottom:16px">
      <button class="lui" data-act="tab" data-id="more">‹ Thêm</button>
    </div>
    <h2>Đổi mật khẩu</h2>
    <form id="pwForm" style="margin-top:14px">
      <div class="field">
        <label>Mật khẩu hiện tại</label>
        <input name="old_password" type="password" autocomplete="current-password" required>
      </div>
      <div class="field">
        <label>Mật khẩu mới (ít nhất 6 ký tự)</label>
        <input name="new_password" type="password" autocomplete="new-password" required>
      </div>
      <div class="field">
        <label>Nhập lại mật khẩu mới</label>
        <input name="confirm" type="password" autocomplete="new-password" required>
      </div>
      <button class="btn pri" type="submit">Đổi mật khẩu</button>
    </form>
    <p class="dim" style="margin-top:12px">
      Đổi xong, các thiết bị khác đang đăng nhập sẽ bị đăng xuất.</p>
  </div>`;
},

/* ---------------- bảng lương ---------------- */

/* Mỗi khoản một dòng, cộng lại ra lương tháng. Bấm vào ô nào sửa ô đó,
   và "+ Thêm dòng" y như chèn dòng trong Excel. */
/* Ca có vấn đề trong tháng — phải sửa ở Bảng công trước khi trả lương. */
caLoi(d){
  const ds = d.ca_loi || [];
  if (!ds.length) return '';
  const gioPhut = ts => new Date(ts * 1000).toLocaleTimeString('vi-VN', {hour: '2-digit', minute: '2-digit'});
  const mota = c => c.kind === 'long' ? `<b>${String(c.hours).replace('.', ',')} giờ</b> — dài bất thường (quên chấm ra, hôm sau mới bấm). Đang <b>được tính đủ</b> vào lương.`
    : c.kind === 'late' ? `bấm ra lúc <b>${esc(c.out)}</b>, trễ hơn giờ hết ca hơn 1 tiếng (đang tính ${gio(c.hours)}). Làm thật thì bấm “Làm thật” ở màn Hôm nay.`
    : c.kind === 'open' ? 'chưa chấm ra — chưa tính giờ nào.'
    : 'quên chấm ra, máy tự đóng <b>0 giờ</b> — chưa tính giờ nào.';
  return `<div class="card plcanh">
    <div class="grow"><b>⚠ ${ds.length} ca cần xem lại trước khi trả lương</b>
      <ul>${ds.map(c => `<li>${ngayDMY(c.date).slice(0, 5)} · vào ${gioPhut(c.in)} · ${mota(c)}</li>`).join('')}</ul>
      <div class="dim">Mở bảng công, bấm ✎ ở ngày đó để điền giờ ra đúng — lương tự tính lại.</div></div>
    <button class="btn nho" data-act="empSheet" data-id="${d.employee.id}">Mở bảng công</button>
  </div>`;
},

hdBadge(hd){
  if (!hd) return '';
  return hd.training ? `<span class="badge dt">🎓 Đào tạo · ${hd.buoi_dao_tao} buổi</span>`
                     : `<span class="badge on">Level ${hd.level}</span>`;
},

/* Dòng hợp đồng ở đầu bảng lương: đào tạo / Level / nhắc thưởng. */
hdLuong(hd){
  if (!hd) return '';
  if (hd.training) return `<div class="dim plhd">Đang đào tạo — giờ công chưa tính thù lao (HĐ Điều 3). Chuyển chính thức ở màn Nhân viên.</div>`;
  return `<div class="dim plhd">Chính thức từ ${ngayDMY(hd.start_date)}${hd.next ? ' · lên Level kế ' + ngayDMY(hd.next) : ' · Level cao nhất'}${
      hd.hold >= 0 ? ' · <span style="color:var(--warn)">đang giữ Level</span>' : ''}${hd.buoi_dao_tao ? ` · ${hd.buoi_dao_tao} buổi đào tạo không tính thù lao` : ''}</div>
    ${hd.thuong_dt ? `<div class="hdnhac">🎁 Ngày ${ngayDMY(hd.thuong_dt)} đủ 3 tháng chính thức → <b>Thưởng hoàn thành đào tạo 300.000đ</b>
      (PL01 mục 5) nếu vẫn đang làm. Bấm “+ Thêm dòng” để thêm.</div>` : ''}`;
},

levelForm(lv, cc){
  return `<p class="dim" style="margin:8px 0">Level tính theo số tháng làm <b>chính thức</b> (từ ngày khai ở màn Nhân viên).
      Tiền gõ theo nghìn đồng (2 = 2.000đ/giờ, 150 = 150.000đ).</p>
    <div class="tblwrap"><table class="luong lvbang">
      <thead><tr><th>Level</th><th class="num">Từ tháng thứ</th><th class="num">Thâm niên (k/giờ)</th><th class="num">Chuyên cần (k/tháng)</th></tr></thead>
      <tbody>${lv.map((r, i) => `<tr data-lv="${i}"><td><b>Level ${i}</b></td>
        <td class="num"><input class="o num" data-k="m" inputmode="numeric" value="${r.m}" ${i === 0 ? 'readonly' : ''}></td>
        <td class="num"><input class="o num" data-k="tn" inputmode="decimal" value="${r.tn}"></td>
        <td class="num"><input class="o num" data-k="cc" inputmode="decimal" value="${r.cc}"></td></tr>`).join('')}</tbody>
    </table></div>
    <div class="row" style="gap:8px;flex-wrap:wrap;margin-top:8px;align-items:flex-end">
      <div class="field" style="margin:0"><label>Chuyên cần: tối thiểu buổi/tháng</label><input id="ccBuoi" type="number" min="0" value="${cc.buoi}" style="width:90px"></div>
      <div class="field" style="margin:0"><label>Trễ tối đa (lần)</label><input id="ccTre" type="number" min="0" value="${cc.tre}" style="width:90px"></div>
      <div class="field" style="margin:0"><label>Mỗi lần trễ tối đa (phút)</label><input id="ccPhut" type="number" min="0" value="${cc.phut}" style="width:90px"></div>
      <div class="field" style="margin:0"><label>Chấm công muộn tới … phút chưa tính trễ</label><input id="ccDu" type="number" min="0" max="60" value="${cc.du}" style="width:90px"></div>
      <button class="btn pri nho" data-act="levelSave">Lưu</button>
    </div>
    <p class="dim" style="margin:8px 0 0">Chuyên cần tự xét: đủ số buổi (làm từ <b>nửa ca</b> trở lên mới tính một buổi), <b>không vắng ca đã xếp</b>,
      trễ không quá số lần / số phút trên — giờ bấm chấm công so với giờ bắt đầu ca, muộn trong số phút “chưa tính trễ” thì bỏ qua
      (mở cửa, bật máy rồi mới bấm được; đặt 0 nếu muốn tính sát từng phút). Người vào trực thay giữa ca không bị tính trễ.
      Nghỉ đột xuất, trực hộ lỗi… máy không biết — bấm vào nút Đạt / Không đạt ở dòng Chuyên cần để chọn tay.
      Thâm niên = giờ công chính thức × mức của Level vào đúng ngày làm.</p>`;
},

payroll(d, dsNhanVien){
  const so = n => n.toLocaleString('vi-VN', {maximumFractionDigits: 1});

  /* Mỗi ô là một <input> thật, gõ thẳng vào rồi rời ô là lưu. Trước đây
     dùng hộp thoại prompt() — trình duyệt chặn nó trong chế độ "thêm vào
     màn hình chính", nên bấm vào ô không có gì xảy ra và không báo lỗi. */
  /* Mỗi dòng: tên khoản + một dòng mô tả nhỏ (lấy từ đâu, Level, lý do) ở
     cột trái; số thẳng cột bên phải kèm đơn vị. Dòng tự tính chỉ sửa được
     ghi chú (và nút đạt/không đạt của chuyên cần). Thâm niên tháng có mốc
     lên Level hiện thành 2 dòng cùng id; xoá + ghi chú chỉ ở dòng đầu. */
  const hang = d.rows.map(r => {
    const src  = r.source;
    const tu   = src === 'tn' || src === 'cc' || src === 'nl';
    const dau  = !r.part;
    const lv   = (r.label.match(/ · Level (\d+)$/) || [])[1];
    const ten  = tu ? r.label.replace(/ · Level \d+$/, '') : r.label;
    let meta = '', ly = '';
    if (src === 'hours') meta = `<span class="pltag gio">⏱ theo giờ công</span>${r.department && !d.split ? `<span class="pltag">${esc(r.department)}</span>` : ''}${
        r.warn_total ? `<span class="pltag canh" title="Dòng này nhân với TỔNG giờ cả tháng, mà số giờ đó đã được trả ở các bảng theo bên. Để yên là trả trùng.">tính trên TỔNG giờ</span>` : ''}`;
    else if (src === 'manual') meta = '<span class="pltag">✎ nhập tay</span>';
    else {
      meta = `<span class="pltag tu">⚙ tự tính</span>${lv != null ? `<span class="pltag lv">Level ${lv}</span>` : ''}`;
      if (src === 'cc' && r.auto_note) {
        const [soLieu, lyDo = ''] = r.auto_note.split(' — ');
        const lyGon = lyDo.replace(/ · quản lý chọn: .*$/, '');
        ly = `<div class="plly"><span>${esc(soLieu)}</span>${lyGon && lyGon !== 'đạt'
          ? `<span class="plloi">${esc(lyGon)}</span>` : (lyGon === 'đạt' ? '<span class="pldat">đủ điều kiện</span>' : '')}</div>`;
      } else if (r.auto_note) ly = `<div class="plly"><span>${esc(r.auto_note)}</span></div>`;
    }
    const giaTri = src === 'cc'
      ? `<button class="ccnut ${r.qty ? 'dat' : 'rot'}" data-act="ccDoi" data-id="${r.id}" data-mode="${r.cc}"
           title="Bấm để đổi: tự động → đạt → không đạt">${r.qty ? '✓ Đạt' : '✗ Không đạt'}</button>${
           r.cc && r.cc !== 'auto' ? '<div class="pltay">chọn tay</div>' : ''}<span class="tugio" data-v="${r.qty}" hidden></span>`
      : (src === 'hours' || src === 'tn' || src === 'nl')
        ? `<span class="tugio" data-v="${r.qty_exact}" title="${src === 'tn' ? 'giờ công chính thức tính ở Level này' : src === 'nl' ? 'giờ công của những ngày đạt mốc này'
            : (r.department ? 'giờ công bên ' + esc(r.department) : 'tổng giờ công tháng này')}">${so(r.qty)}</span><small>giờ</small>`
        : `<input class="o num" data-f="qty" inputmode="decimal" value="${soGo(r.qty)}" placeholder="0">`;
    const heSo = tu
      ? `<span class="hsco" data-v="${r.rate}">${so(r.rate || 0)}</span><small>${src === 'tn' || src === 'nl' ? 'k/giờ' : 'k'}</small>`
      : `<input class="o num" data-f="rate" inputmode="decimal" value="${soGo(r.rate)}" placeholder="0"><small>${src === 'hours' ? 'k/giờ' : 'k'}</small>`;
    return `<tr data-id="${r.id}" class="plrow ${src}${dau ? '' : ' phu'}">
      <td class="plkhoan">${tu ? `<div class="plten">${esc(ten)}</div>`
          : `<input class="o oten" data-f="label" value="${esc(r.label)}" placeholder="tên khoản">`}
        <div class="plmeta">${meta}</div>${ly}</td>
      <td class="plso" data-nhan="Giá trị">${giaTri}</td>
      <td class="plso plhs" data-nhan="Hệ số">${heSo}</td>
      <td class="pltien${r.amount ? '' : ' zero'}" data-tien>${tienLuong(r.amount)}</td>
      <td class="plghi">${dau ? `<input class="o" data-f="note" value="${esc(r.note || '')}" placeholder="ghi chú…">` : ''}</td>
      <td class="plx">${dau && src !== 'nl' ? `<button class="xoa" data-act="payDel" data-id="${r.id}" data-label="${esc(r.label)}" title="Xoá dòng">×</button>` : ''}</td>
    </tr>`;
  }).join('');

  return `<div class="wrap wide">
    <div class="row" style="margin-bottom:12px">
      <div class="grow"><h2>Bảng lương</h2></div>
      <input type="month" id="month" value="${esc(d.month)}" class="thangchon">
    </div>

    <div class="chips">
      <button class="chip" data-act="payAll">📋 Cả nhóm</button>
      ${dsNhanVien.map(e => { const tt = (d.status || {})[e.id];
        return `<button class="chip${e.id===d.employee.id?' on':''}" data-act="pickEmp" data-id="${e.id}"
         title="${tt === 'seen' ? 'đã gửi, nhân viên đã xem' : tt === 'sent' ? 'đã gửi, chưa xem' : ''}"
         >${esc(e.name)}${e.nghi ? '<span class="nghitag">đã nghỉ</span>' : ''}${tt ? `<span class="guitag ${tt}">${tt === 'seen' ? '✓✓' : '✓'}</span>` : ''}</button>`; }).join('')}
    </div>

    ${d.split ? `<div class="chips">
      ${d.tabs.map(t => `<button class="chip${t.id === d.department_id ? ' on' : ''}${
          t.total ? ' dem' : ''}" data-act="payBp" data-id="${t.id}"
         >${esc(t.name)}${t.total ? `<i>${tienLuong(t.total)}</i>` : ''}</button>`).join('')}
    </div>` : ''}

    <div class="card plhead">
      <div class="grow">
        <div class="plnguoi">${esc(d.employee.name)} ${Views.hdBadge(d.hd)}</div>
        ${Views.hdLuong(d.hd)}
        <div class="plstat">
          <span><b>${so(d.split ? (d.tab_hours ?? 0) : d.hours)}</b> giờ công${d.split ? ' bên ' + esc(d.department) : ''}${
            d.hd && d.hd.buoi_dao_tao && !d.hd.training ? ' <em>(từ ngày chính thức)</em>' : ''}</span>
          <span>tháng ${Number(d.month.slice(5))}/${d.month.slice(0, 4)}</span>
        </div>
      </div>
      <div class="pltongbox">
        <div class="dim">Tổng lương</div>
        <b id="tongTren">${tienLuong(d.total)}</b>
        <button class="btn ghost nho" data-act="sharePay" title="Tải / chia sẻ ảnh bảng lương">🖼 Lưu ảnh</button>
      </div>
    </div>

    <div class="card guicard${d.published ? (d.published.changed ? ' canh' : ' da') : ''}">
      ${d.nghi && !d.published ? `<div class="grow"><b>${esc(d.employee.name)} đã nghỉ</b>
          <div class="dim">Tài khoản không còn đăng nhập được nên không gửi trong app — bấm “Lưu ảnh” rồi gửi qua Zalo.</div></div>
        <button class="btn nho" data-act="sharePay">🖼 Lưu ảnh</button>`
      : d.published ? `<div class="grow">
          <b>${d.published.changed ? '⚠ Đã sửa sau khi gửi' : '✓ Đã gửi cho ' + esc(d.employee.name)}</b>
          <div class="dim">Gửi lúc ${ngayGio(d.published.at)} · ${tienLuong(d.published.total)}${
            d.published.seen_at ? ` · đã xem ${ngayGio(d.published.seen_at)}` : ' · chưa xem'}${
            d.published.changed ? ' — nhân viên vẫn thấy bảng cũ' : ''}</div></div>
        ${d.published.changed ? '<button class="btn pri nho" data-act="payPublish">Gửi lại</button>' : ''}
        <button class="btn ghost nho" data-act="payUnpublish">Thu lại</button>`
      : `<div class="grow"><b>Chưa gửi</b>
          <div class="dim">Gửi xong, ${esc(d.employee.name)} mở app → Thêm → Lương của tôi là thấy.</div></div>
        <button class="btn pri nho" data-act="payPublish">Gửi cho nhân viên</button>`}
    </div>

    ${d.dang_ca ? `<p class="dim" style="margin:-4px 2px 12px">⏱ ${esc(d.employee.name)} đang trong ca từ ${gioPhut(d.dang_ca)} — giờ của ca này cộng vào lương sau khi chấm ra${d.published ? '' : ', nên hết ca hãy gửi'}.</p>` : ''}
    ${Views.caLoi(d)}

    <div class="tblwrap">
      <table class="luong pl" id="bangLuong">
        <colgroup><col><col class="c-so"><col class="c-hs"><col class="c-tien"><col class="c-ghi"><col class="c-x"></colgroup>
        <thead><tr>
          <th>Khoản</th><th class="num">Giá trị</th><th class="num" title="theo nghìn đồng: 18 = 18.000đ">Hệ số</th>
          <th class="num">Thành tiền</th><th>Ghi chú</th><th></th>
        </tr></thead>
        <tbody>${hang || '<tr><td colspan="6" class="dim" style="padding:18px">Chưa có khoản nào.</td></tr>'}</tbody>
        <tfoot><tr><td colspan="6"><div class="pltongdong"><span>Tổng lương</span><b id="tongLuong">${tienLuong(d.total)}</b></div></td></tr></tfoot>
      </table>
    </div>

    <div class="row" style="gap:8px;margin-top:12px;flex-wrap:wrap">
      <button class="btn" data-act="payAdd" data-source="manual">+ Thêm dòng</button>
      ${d.split
        ? `<button class="btn" data-act="payAdd" data-source="hours">+ Dòng theo giờ</button>`
        : `<span class="row" style="gap:6px">
             <button class="btn" data-act="payAdd" data-source="hours">+ Dòng theo giờ</button>
             <select id="bpMoi" class="bpchon">
               ${(d.departments || []).map(b => `<option value="${b.id}">${esc(b.name)} — ${so(b.hours)} giờ</option>`).join('')}
             </select>
           </span>`}
      ${d.can_copy ? `<button class="btn" data-act="payCopy">Chép từ tháng trước</button>` : ''}
    </div>
    <details class="hd" style="margin-top:10px"><summary>Hướng dẫn</summary><p>
      Gõ thẳng vào ô rồi bấm ra ngoài là lưu. Hệ số và giá trị gõ theo <b>nghìn đồng</b> (18 = 18.000đ/giờ, thưởng 500 = 500.000đ); thành tiền hiện đủ đồng.
      ${d.split
        ? `Mọi dòng thêm ở đây đều thuộc bảng <b>${esc(d.department)}</b> — thưởng
           của bên nào thì nằm trong bảng bên đó. Nút <b>Gửi bảng này</b> xuất
           đúng một tấm ảnh cho riêng bảng đang mở.`
        : 'Dòng theo giờ tự lấy số giờ của đúng bên đã chọn, chỉ cần điền hệ số.'}
      Bấm <b>Gửi cho nhân viên</b> thì người đó mở app → Thêm → Lương của tôi là thấy; sửa sau khi gửi thì bấm Gửi lại.</p></details>
    ${d.unassigned_hours && d.department_id !== -1
      ? `<p class="dim" style="color:var(--warn);margin-top:6px">
      Còn ${so(d.unassigned_hours)} giờ chưa ghi bộ phận${d.split ? ' — nằm ở bảng riêng của nó' : ''}.
      Muốn dồn vào đúng bên thì vào Bảng công của người này, bấm ✎ ở dòng ngày
      để điền bộ phận cho những ca đó.</p>` : ''}

    <details class="hd" id="levelBox" style="margin-top:12px"><summary>⚙ Bảng Level · thâm niên · chuyên cần (theo hợp đồng)</summary>
      <div id="levelForm"><span class="dim">Đang tải…</span></div></details>

    <div class="row" style="gap:8px;margin-top:14px;flex-wrap:wrap">
      <button class="btn ghost" data-act="payPublishAll">Gửi cả nhóm tháng ${Number(d.month.slice(5))}</button>
      <button class="btn ghost" data-act="csvPay">Tải file CSV</button>
    </div>
  </div>`;
},

/* Bảng tổng lương cả nhóm: mỗi người một dòng, bấm vào là mở bảng chi tiết. */
payrollAll(d, dsNhanVien){
  const so = n => (n || 0).toLocaleString('vi-VN', {maximumFractionDigits: 1});
  const tien = n => n ? tienLuong(n) : '<span class="zero">—</span>';
  const thang = Number(d.month.slice(5));
  const chuaGui = d.rows.filter(r => r.active && r.total > 0 && (!r.sent || r.sent.changed)).length;
  const daNghi  = d.rows.filter(r => !r.active && r.total > 0);
  const coLoi   = d.rows.filter(r => r.ca_loi).length;
  const gui = r => !r.active && !r.sent ? '<span class="dim">gửi ảnh qua Zalo</span>'
    : !r.sent ? '<span class="badge">chưa gửi</span>'
    : r.sent.changed ? '<span class="badge warn">đã sửa sau khi gửi</span>'
    : r.sent.seen ? '<span class="badge on">✓✓ đã xem</span>' : '<span class="badge on">✓ đã gửi</span>';
  return `<div class="wrap wide">
    <div class="row" style="margin-bottom:12px">
      <div class="grow"><h2>Bảng lương</h2></div>
      <input type="month" id="month" value="${esc(d.month)}" class="thangchon">
    </div>
    <div class="chips">
      <button class="chip on" data-act="payAll">📋 Cả nhóm</button>
      ${dsNhanVien.map(e => `<button class="chip" data-act="pickEmp" data-id="${e.id}">${esc(e.name)}${e.nghi ? '<span class="nghitag">đã nghỉ</span>' : ''}</button>`).join('')}
    </div>

    <div class="card plhead">
      <div class="grow">
        <div class="plnguoi">Tổng lương tháng ${thang}/${d.month.slice(0, 4)}</div>
        <div class="plstat">
          <span><b>${d.rows.length}</b> người</span>
          <span><b>${so(d.sum.hours)}</b> giờ công</span>
          ${chuaGui ? `<span style="color:var(--warn)"><b style="color:var(--warn)">${chuaGui}</b> bảng chưa gửi</span>` : (d.rows.length ? '<span>đã gửi hết</span>' : '')}
          ${coLoi ? `<span style="color:var(--warn)">⚠ <b style="color:var(--warn)">${coLoi}</b> người có ca cần sửa</span>` : ''}
        </div>
      </div>
      <div class="pltongbox"><div class="dim">Cả nhóm</div><b>${tienLuong(d.sum.total)}</b></div>
    </div>

    <div class="tblwrap">
      <table class="luong pl plall">
        <thead><tr><th>Nhân viên</th><th class="num">Giờ công</th><th class="num">Lương giờ</th><th class="num">Thâm niên</th>
          <th class="num">Chuyên cần</th><th class="num">Khoản khác</th><th class="num">Tổng</th><th>Gửi</th></tr></thead>
        <tbody>${d.rows.map(r => `<tr class="plrow all" data-act="pickEmp" data-id="${r.id}">
          <td class="plkhoan"><div class="plten">${esc(r.name)}${r.active ? '' : ' <span class="badge bad">đã nghỉ</span>'}</div>
            <div class="plmeta">${r.training ? '<span class="pltag canh">🎓 đào tạo</span>' : r.level >= 0 ? `<span class="pltag lv">Level ${r.level}</span>` : ''}${
              r.ca_loi ? `<span class="pltag canh">⚠ ${r.ca_loi} ca cần sửa</span>` : ''}</div></td>
          <td class="plso" data-nhan="Giờ công">${r.hours ? so(r.hours) : '<span class="zero">—</span>'}</td>
          <td class="plso" data-nhan="Lương giờ">${tien(r.gio)}</td>
          <td class="plso" data-nhan="Thâm niên">${tien(r.tn)}</td>
          <td class="plso" data-nhan="Chuyên cần">${r.cc_dat === null ? '<span class="zero">—</span>' : r.cc_dat ? tien(r.cc) : '<span class="plrot">không đạt</span>'}</td>
          <td class="plso" data-nhan="Khoản khác">${tien(r.khac)}</td>
          <td class="pltien${r.total ? '' : ' zero'}">${tienLuong(r.total)}</td>
          <td class="plgui">${gui(r)}</td>
        </tr>`).join('') || '<tr><td colspan="8" class="dim" style="padding:18px">Chưa có ai trong tháng này.</td></tr>'}</tbody>
        <tfoot><tr class="plsum">
          <td>Cộng</td><td class="plso">${so(d.sum.hours)}</td><td class="plso">${tien(d.sum.gio)}</td><td class="plso">${tien(d.sum.tn)}</td>
          <td class="plso">${tien(d.sum.cc)}</td><td class="plso">${tien(d.sum.khac)}</td><td class="pltien">${tienLuong(d.sum.total)}</td><td></td>
        </tr></tfoot>
      </table>
    </div>
    ${daNghi.length ? `<div class="card plcanh" style="margin-top:10px"><div class="grow">
      <b>${esc(daNghi.map(r => r.name).join(', '))} đã nghỉ nhưng tháng này còn giờ công</b>
      <div class="dim">Tài khoản đã xoá nên không xem được trong app — mở bảng của người đó, bấm “Lưu ảnh” rồi gửi qua Zalo.</div></div></div>` : ''}
    <p class="dim" style="margin-top:8px">Bấm vào một người để mở bảng chi tiết và sửa. Số ở đây lấy thẳng từ bảng từng người.</p>

    <div class="row" style="gap:8px;margin-top:12px;flex-wrap:wrap">
      <button class="btn pri nho" data-act="paySumPublish">Gửi cả nhóm tháng ${thang}</button>
      <button class="btn ghost nho" data-act="csvPaySum">Tải file CSV</button>
    </div>
  </div>`;
},

/* Nhật ký lỗi: lỗi giống nhau gom một thẻ, mới nhất ở trên. */
loiLog(r){
  const luc = ts => { const d = new Date(ts * 1000); const p = n => String(n).padStart(2, '0');
    return `${p(d.getDate())}/${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}`; };
  const g = r.groups || [];
  return `<div class="wrap">
    <button class="lui" data-act="tab" data-id="more">‹ Thêm</button>
    <h2>Lỗi trên app</h2>
    <p class="dim" style="margin:2px 0 12px">Lỗi máy chủ và lỗi giao diện trên máy nhân viên tự ghi vào đây. Gặp lỗi thì chụp màn này gửi người sửa.
      <br>PHP ${esc(r.php)} · SQLite ${esc(r.sqlite)}</p>
    <div class="list">${g.length ? g.map(x => `<div class="item loidong">
        <div class="grow">
          <div class="row" style="gap:6px;flex-wrap:wrap;margin-bottom:4px">
            <span class="badge ${x.kind === 'js' ? 'warn' : 'bad'}">${x.kind === 'js' ? 'giao diện' : 'máy chủ'}</span>
            ${x.action && x.action !== 'client_error' ? `<span class="badge">${esc(x.action)}</span>` : ''}
            ${x.count > 1 ? `<span class="badge">× ${x.count} lần</span>` : ''}
            ${x.new ? '<span class="badge on">mới</span>' : ''}
            <span class="dim">${luc(x.last)}${x.count > 1 ? ' · lần đầu ' + luc(x.first) : ''}</span>
          </div>
          <code>${esc(x.msg)}</code>
          ${x.who ? `<div class="dim" style="margin-top:3px">${esc(x.who)}</div>` : ''}
        </div></div>`).join('')
      : '<div class="item"><span class="muted">Chưa có lỗi nào. 🎉</span></div>'}</div>
    ${g.length && API.user.role === 'owner' ? `<button class="btn ghost nho" data-act="loiClear" style="margin-top:12px;color:var(--bad)">Xoá nhật ký lỗi</button>
      <p class="dim" style="margin:6px 0 0">Xoá khi các lỗi này đã được sửa, để lỗi mới dễ thấy.</p>` : ''}
  </div>`;
},

/* ---------------- sổ tay hỏi – đáp ---------------- */

/* Sổ tay chia MỤC CHA (A, B, C… theo thứ tự chủ xếp) và ĐIỀU CON đánh số
   1, 2, 3 trong mục — chủ nhắn "xem A3" là nhân viên mở mục A, điều 3.
   Bản nháp không chiếm số (nhân viên không thấy số nhảy cóc). Chế độ "Sắp
   xếp" cho chủ dời mục / điều lên xuống, đổi tên, xoá mục trống. */
soTay(d, mo, nhom, xep){
  const luc = ts => { const x = new Date(ts * 1000); const p = n => String(n).padStart(2, '0'); return `${p(x.getDate())}/${p(x.getMonth() + 1)}`; };
  const ql = d.can_edit;
  const cats = (d.cats || []).filter(c => ql || d.rows.some(r => r.cat_id === c.id));
  const theoMuc = id => d.rows.filter(r => r.cat_id === id);
  const maTheoNo = no => (d.rows.find(r => r.no === no) || {}).code || '';
  const dangHien = d.rows.filter(r => r.active);

  const cho = (d.asks || []).length ? `<div class="card plcanh sthoi" style="display:block">
      <b style="color:var(--warn)">💬 ${d.asks.length} câu hỏi / góp ý chờ trả lời</b>
      ${d.asks.map(a => `<div class="sthoidong" data-ask="${a.id}">
        <div><b>${esc(a.name)}</b> <span class="dim">· ${luc(a.created_at)}</span></div>
        <div class="sthoichu">${esc(a.text)}</div>
        <div class="row" style="gap:6px;flex-wrap:wrap;margin-top:8px">
          <select class="stchon"><option value="0">— đã có ở điều… —</option>
            ${cats.map(c => { const ds = theoMuc(c.id).filter(r => r.active); return ds.length ? `<optgroup label="${esc(c.letter + ' · ' + c.name)}">${
              ds.map(r => `<option value="${r.no}">${esc(r.code)} · ${esc(r.title.slice(0, 40))}</option>`).join('')}</optgroup>` : ''; }).join('')}</select>
          <input class="stloi" placeholder="hoặc nhắn một câu trả lời…" maxlength="600">
        </div>
        <div class="row" style="gap:6px;flex-wrap:wrap;margin-top:6px">
          <button class="btn pri nho" data-act="stTraLoi" data-id="${a.id}">Gửi trả lời</button>
          <button class="btn nho" data-act="stVietMoi" data-id="${a.id}">✍ Viết thành điều mới</button>
          <button class="btn ghost nho" data-act="stHoiXoa" data-id="${a.id}" style="color:var(--bad)">Xoá</button>
        </div></div>`).join('')}</div>` : '';

  const cuaToi = (d.my_asks || []).length ? `<h3 class="muc">Câu hỏi của tôi</h3>
    <div class="list">${d.my_asks.map(a => { const ma = a.answer_no ? maTheoNo(a.answer_no) : ''; return `<div class="item" style="display:block">
      <div>${esc(a.text)} <span class="dim">· ${luc(a.created_at)}</span></div>
      ${a.status === 'answered'
        ? `<div class="sttl">${a.unseen ? '<span class="badge on">mới</span> ' : ''}↳ ${ma ? `<button class="stlink" data-act="stMo" data-no="${a.answer_no}">xem điều ${esc(ma)}</button>` : ''}${
            a.reply ? ` ${esc(a.reply)}` : ''}</div>`
        : '<div class="dim" style="margin-top:3px">đang chờ quản lý trả lời</div>'}</div>`; }).join('')}</div>` : '';

  const dieu = (r, c) => xep
    ? `<div class="stdieu stxep${r.active ? '' : ' nhap'}"><div class="stdong">
        <span class="stso${r.code ? '' : ' nhapso'}">${r.code ? esc(r.code) : 'nháp'}</span>
        <span class="grow sttieu">${esc(r.title)}</span>
        <button class="stmv" data-act="stLen" data-id="${r.id}" title="Lên trên">↑</button>
        <button class="stmv" data-act="stXuong" data-id="${r.id}" title="Xuống dưới">↓</button>
        <button class="stmv" data-act="stSua" data-id="${r.id}" title="Sửa / chuyển mục">✎</button></div></div>`
    : `<details class="stdieu${r.active ? '' : ' nhap'}" data-id="${r.id}" data-ma="${esc(r.code.toLowerCase())}"${mo === r.id ? ' open' : ''}
          data-tim=" ${esc(timChu(r.code + ' ' + r.title + ' ' + r.body + ' ' + c.name))} ">
        <summary><span class="stso${r.code ? '' : ' nhapso'}">${r.code ? esc(r.code) : 'nháp'}</span>
          <span class="grow"><span class="sttieu">${esc(r.title)}</span>
            ${r.new || !r.active ? `<span class="stphu">${r.new ? '<span class="pltag lv">mới</span>' : ''}${
              r.active ? '' : '<span class="pltag canh">nháp — nhân viên chưa thấy, chưa có số</span>'}</span>` : ''}</span>
          <span class="stmui">›</span></summary>
        <div class="stbody">${r.body ? dsHtml(r.body) : '<span class="dim">(chưa có nội dung)</span>'}</div>
        <div class="row stnut">
          <span class="dim grow">cập nhật ${luc(r.updated_at)}</span>
          ${ql ? `${r.code ? `<button class="btn ghost nho" data-act="stChep" data-id="${r.id}">📋 Chép lời nhắn</button>` : ''}
            <button class="btn nho" data-act="stSua" data-id="${r.id}">✎ Sửa</button>` : ''}
        </div>
      </details>`;

  const muc = c => { const ds = theoMuc(c.id); return `<section class="stmuc" data-muc="${c.id}">
      <div class="stmuchd">${xep
        ? `<span class="stchu">${esc(c.letter)}</span>
           <input class="stmucten" data-id="${c.id}" value="${esc(c.name)}" maxlength="40" aria-label="Tên mục ${esc(c.letter)}">
           <button class="stmv" data-act="stMucTen" data-id="${c.id}" title="Lưu tên mục">✓</button>
           <button class="stmv" data-act="stMucLen" data-id="${c.id}" title="Đưa mục lên">↑</button>
           <button class="stmv" data-act="stMucXuong" data-id="${c.id}" title="Đưa mục xuống">↓</button>
           ${ds.length ? '' : `<button class="stmv" data-act="stMucXoa" data-id="${c.id}" title="Xoá mục trống" style="color:var(--bad)">✕</button>`}`
        : `<span class="stchu">${esc(c.letter)}</span><b class="grow">${esc(c.name)}</b>
           <span class="dim">${c.n} điều${ql && c.nhap ? ` · ${c.nhap} nháp` : ''}</span>`}</div>
      ${ds.map(r => dieu(r, c)).join('') || `<div class="item"><span class="muted">Mục này chưa có điều nào.</span></div>`}
    </section>`; };

  const hienMuc = cats.filter(c => !nhom || c.id === nhom);
  return `<div class="wrap">
    <button class="lui" data-act="tab" data-id="more">‹ Thêm</button>
    <h2>📖 Sổ tay</h2>
    <p class="dim" style="margin:2px 0 12px">Hỏi – đáp những việc hay gặp ở quán. Quản lý nhắn “xem A3” thì mở mục <b>A</b>, điều số <b>3</b>.</p>

    ${cho}

    ${d.rows.length && !xep ? `<input id="stTim" class="sttim" type="search" placeholder="🔍 Tìm chữ, hoặc mã như A3…" autocomplete="off">` : ''}
    ${cats.length > 1 && !xep ? `<div class="chips" style="margin-top:10px">
        <button class="chip${!nhom ? ' on' : ''}" data-act="stNhom" data-id="">Tất cả</button>
        ${cats.map(c => `<button class="chip${nhom === c.id ? ' on' : ''}" data-act="stNhom" data-id="${c.id}"><b>${esc(c.letter)}</b> · ${esc(c.name)}</button>`).join('')}</div>` : ''}

    ${ql ? `<div class="row" style="gap:8px;flex-wrap:wrap;margin-top:12px">
      ${xep ? '<button class="btn pri nho" data-act="stXep">✓ Xong sắp xếp</button>'
            : `<button class="btn pri nho" data-act="stThem">+ Thêm điều</button>
               ${cats.length ? '<button class="btn nho" data-act="stXep">⇅ Sắp xếp · mục</button>' : ''}
               ${d.rows.length ? '' : '<button class="btn nho" data-act="stMau">+ Lấy 6 điều mẫu (nháp)</button>'}`}
    </div>` : ''}
    ${xep ? `<p class="dim" style="margin:8px 0 0">Bấm ↑ ↓ để đổi thứ tự — <b>chữ của mục và số của điều đổi theo</b> (B thành A…), nên đổi xong nhớ báo nhân viên mã mới nếu đã từng nhắn mã cũ. Sửa tên mục rồi bấm ✓.</p>` : ''}

    <div class="stds">${hienMuc.map(muc).join('')}
      <div class="item sttrong" id="stTrong" hidden><span class="muted">Không tìm thấy điều nào khớp. Gửi câu hỏi ở dưới nhé.</span></div>
      ${cats.length ? '' : `<div class="card trong"><p class="muted" style="margin:0">${ql
        ? 'Sổ tay còn trống. Thêm điều đầu tiên (chọn hoặc đặt tên mục cha cho nó), hoặc lấy 6 điều mẫu soạn sẵn từ hợp đồng — dạng nháp, bạn sửa lại rồi mới cho nhân viên thấy.'
        : 'Sổ tay chưa có nội dung. Có gì thắc mắc cứ gửi câu hỏi ở dưới.'}</p></div>`}
    </div>

    ${xep ? `<div class="card" style="margin-top:12px"><b>+ Thêm mục cha</b>
      <div class="row" style="gap:8px;margin-top:8px"><input id="stMucMoiTen" class="stloi" maxlength="40" placeholder="ví dụ: Quầy & thu ngân">
      <button class="btn pri nho" data-act="stMucThem">Thêm</button></div></div>` : ''}

    ${xep ? '' : cuaToi}

    ${xep ? '' : `<h3 class="muc">Chưa thấy câu trả lời?</h3>
    <div class="card" style="margin-bottom:0">
      <textarea id="stHoiChu" class="stta" rows="3" maxlength="600" placeholder="Viết câu hỏi hoặc góp ý của bạn — quản lý trả lời và đưa vào sổ tay cho cả nhóm cùng xem."></textarea>
      <button class="btn pri nho" data-act="stHoi" style="margin-top:8px">Gửi câu hỏi / góp ý</button>
    </div>`}
  </div>`;
},

soTayEdit(e, d){
  const moi = !e.id;
  const cats = (d && d.cats) || [];
  const chon = e.cat_id || (cats.length ? cats[0].id : 'new');
  return `<div class="wrap">
    <button class="lui" data-act="tab" data-id="soTay">‹ Sổ tay</button>
    <h2>${moi ? 'Thêm điều mới' : e.code ? 'Sửa điều ' + esc(e.code) : 'Sửa bản nháp'}</h2>
    ${e.ask_text ? `<div class="card" style="border-color:var(--acc)"><div class="dim">Trả lời câu hỏi của ${esc(e.ask_name || 'nhân viên')}:</div>${esc(e.ask_text)}</div>` : ''}
    <input type="hidden" id="stId" value="${e.id || 0}"><input type="hidden" id="stAsk" value="${e.ask_id || 0}">
    <div class="field"><label>Mục cha</label>
      <select id="stMuc">${cats.map(c => `<option value="${c.id}"${chon === c.id ? ' selected' : ''}>${esc(c.letter)} · ${esc(c.name)}</option>`).join('')}
        <option value="new"${chon === 'new' ? ' selected' : ''}>+ Mục mới…</option></select>
      <input id="stMucMoi" maxlength="40" placeholder="Tên mục mới, ví dụ: Chấm công" autocomplete="off" style="margin-top:8px"${chon === 'new' ? '' : ' hidden'}></div>
    <div class="field"><label>Câu hỏi / tiêu đề</label>
      <input id="stTen" value="${esc(e.title || '')}" maxlength="200" placeholder="ví dụ: Quên bấm Ra ca thì làm sao?" autocomplete="off"></div>
    <div class="field"><label>Trả lời</label>
      <textarea id="stThan" class="stta" rows="10" maxlength="6000" data-ds placeholder="Gõ “- ” hoặc “1. ” đầu dòng để tạo danh sách. Enter = mục tiếp theo, Tab = mục con.">${esc(e.body || '')}</textarea>
      ${dsThanh('stThan')}</div>
    <label class="pick${moi || e.active ? ' on' : ''}" style="margin-bottom:12px">
      <input type="checkbox" id="stHien" ${moi || e.active ? 'checked' : ''}>
      <div><b>Hiện cho nhân viên</b><div class="dim">Bỏ tick = bản nháp, chỉ chủ / quản lý thấy, chưa chiếm số.</div></div></label>
    <button class="btn pri" data-act="stSave">${moi ? 'Thêm vào sổ tay' : 'Lưu'}</button>
    <p class="dim" style="margin:8px 0 0">Điều mới đứng cuối mục. Muốn đổi vị trí: ở Sổ tay bấm <b>⇅ Sắp xếp</b>.</p>
    ${moi ? '' : `<button class="btn ghost" data-act="stXoa" data-id="${e.id}" style="margin-top:14px;color:var(--bad)">Xoá điều này</button>
      <p class="dim" style="margin:6px 0 0">Xoá rồi thì các điều phía sau trong cùng mục lùi lên một số.</p>`}
  </div>`;
},

/* ---------------- lương của tôi (nhân viên) ---------------- */
luongToi(ds, chon, d){
  const so = n => (n || 0).toLocaleString('vi-VN', {maximumFractionDigits: 1});
  const thang = m => `Tháng ${Number(m.slice(5))}/${m.slice(0, 4)}`;
  if (!ds.length) return `<div class="wrap"><h2>Lương của tôi</h2>
    <div class="card trong"><p class="muted" style="margin:0">Chưa có bảng lương nào. Chủ gửi bảng lương tháng nào thì tháng đó hiện ở đây.</p></div></div>`;
  return `<div class="wrap">
    <h2 style="margin-bottom:10px">Lương của tôi</h2>
    <div class="chips">${ds.map(r => `<button class="chip${r.month === chon ? ' on' : ''}" data-act="luongThang" data-id="${r.month}"
        >${thang(r.month)}${r.seen ? '' : '<span class="guitag moi">mới</span>'}</button>`).join('')}</div>
    ${d ? d.sheets.map((b, i) => `<div class="card luongtoi">
      <div class="row" style="margin-bottom:8px"><div class="grow"><b>${thang(d.month)}</b>
        <div class="dim">${b.split ? 'Bảng ' + esc(b.department) + ' · ' : ''}${b.tab_hours != null ? so(b.tab_hours) : so(b.hours)} giờ công</div></div>
        <button class="btn ghost nho" data-act="luongAnh" data-id="${i}">🖼 Lưu ảnh</button></div>
      <div class="tblwrap"><table class="luong">
        <thead><tr><th class="khoancol">Khoản</th><th class="num">Giá trị</th><th class="num">Hệ số (k)</th><th class="num">Thành tiền</th></tr></thead>
        <tbody>${b.rows.map(r => `<tr><td class="khoancol">${esc(r.label)}${r.note ? `<div class="dim">${esc(r.note)}</div>` : ''}</td>
          <td class="num">${r.qty ? so(r.qty) : ''}</td><td class="num">${r.rate ? so(r.rate) : ''}</td>
          <td class="num tien">${r.amount ? tienLuong(r.amount) : ''}</td></tr>`).join('')}</tbody>
        <tfoot><tr><th colspan="3">Tổng lương</th><td class="num tong">${tienLuong(b.total)}</td></tr></tfoot>
      </table></div></div>`).join('') +
      (d.sheets.length > 1 ? `<div class="card"><b>Tổng cả tháng: ${tienLuong(d.total)}</b></div>` : '') +
      `<p class="dim" style="margin-top:8px">Chủ gửi lúc ${ngayGio(d.at)}. Thấy sai thì báo chủ / quản lý.</p>` : ''}
  </div>`;
},

/* ---------------- nhân viên đăng ký ca rảnh ---------------- */

/* Lưới 7 ngày × các ca. Tick vào buổi mình rảnh, không có nút Lưu riêng —
   tick tới đâu ghi tới đó, vì nhân viên hay tick xong là thoát luôn. */
availability(d, bpXem){
  const daChon = new Set(d.chosen);
  const dsBp   = d.departments || [];   /* rỗng = người này chỉ làm một bên */

  /* MỘT bảng cho MỘT bộ phận, chuyển bên bằng dãy nút ở trên.

     Trước đây nhồi cả ba bên vào cùng một dòng: sáu nút một hàng, tên bên
     lặp lại mười bốn lần, và muốn biết "tuần này mình nhận gym mấy buổi"
     thì phải dò từng dòng. Tách ra thì mỗi lần chỉ trả lời một câu hỏi,
     và cái bảng quay về đúng dạng gọn như hồi chưa có bộ phận. */
  const bp = dsBp.length
    ? (dsBp.find(p => p.id === bpXem) || dsBp[0])
    : {id: 0, name: ''};

  /* Đếm riêng từng bên, hiện ngay trên nút chuyển — không thì phải bấm qua
     từng bên mới biết bên nào mình còn chưa đăng ký buổi nào. */
  const demBen = id => d.chosen.filter(k => k.endsWith('|' + id)).length;

  const chuyenBen = dsBp.length > 1 ? `
    <div class="chips">
      ${dsBp.map(p => {
        const n = demBen(p.id);
        return `<button class="chip${p.id === bp.id ? ' on' : ''}${n ? ' dem' : ''}"
           data-act="availBp" data-id="${p.id}" data-bp="${p.id}"
           >${esc(p.name)}${n ? `<i>${n}</i>` : ''}</button>`;
      }).join('')}
    </div>` : '';

  const dong = ngay => d.shifts.map(s => {
    const key = ngay.date + '|' + s.id + '|' + bp.id;
    const xep = d.assigned[ngay.date + '|' + s.id];
    /* Đã được xếp buổi này rồi thì không nhận thêm bên nào được nữa, nên ô
       này khoá ở mọi bên — kèm tên bên đã xếp, khỏi phải đi hỏi. */
    if (xep) return `<span class="slot done">${esc(s.name)}<small>${esc(xep)}</small></span>`;
    return `<button class="slot${daChon.has(key) ? ' on' : ''}" data-act="avail"
                    data-key="${key}"${d.locked ? ' disabled' : ''}>${esc(s.name)}</button>`;
  }).join('');

  return `<div class="wrap">
    <div class="row" style="margin-bottom:4px">
      <div class="grow"><h2>Ca rảnh</h2></div>
      <button class="badge" data-act="week" data-d="-7">‹</button>
      <button class="badge" data-act="week" data-d="7">›</button>
    </div>
    <p class="dim" style="margin:0 0 14px">
      Tuần ${esc(d.days[0].short)} – ${esc(d.days[6].short)}
      ${d.locked ? ' · <span style="color:var(--warn)">đã chốt lịch</span>' : ''}</p>

    ${chuyenBen}

    ${d.locked ? `<div class="card" style="padding:12px">
      <b>Tuần này đã chốt</b>
      <div class="dim">Lịch bên dưới là ca của bạn. Cần đổi thì nhắn quản lý.</div>
    </div>` : `<p class="dim" style="margin:-4px 0 12px">
      ${dsBp.length > 1
        ? `Đang đăng ký cho <b>${esc(bp.name)}</b> — bấm vào buổi bạn nhận trực bên này.
           Buổi nào nhận cả bên khác thì bấm sang bên đó chọn tiếp.`
        : 'Bấm vào buổi bạn rảnh.'}
      Xong hết thì bấm <b>Xác nhận</b> ở cuối trang.</p>`}

    <!-- Cả tuần xếp ngang: bảy cột, mỗi cột một ngày, ca xếp dọc trong cột
         — nhìn một lượt là thấy cả tuần mình nhận buổi nào. -->
    <div class="tuan">
      ${d.days.map(ngay => `
        <div class="tngay${ngay.today ? ' nay' : ''}">
          <div class="tdau"><b>${esc(ngay.label.replace('Thứ ', 'T').replace('Chủ nhật', 'CN'))}</b>
            <span>${esc(ngay.short)}</span></div>
          <div class="tca">${dong(ngay)}</div>
        </div>`).join('')}
    </div>

    ${d.locked ? '' : `
      <div class="xacnhan" id="xacnhan">
        <div class="row" style="margin-bottom:10px">
          <div class="grow">
            <b id="soBuoi">${demBuoi(d.chosen)} buổi đã chọn</b>
            <div class="dim" id="tinhTrang">${
              d.submitted_at
                ? '✓ Đã gửi lúc ' + new Date(d.submitted_at * 1000)
                    .toLocaleString('vi-VN', {hour:'2-digit', minute:'2-digit',
                                              day:'2-digit', month:'2-digit'})
                : 'Chưa gửi cho quản lý'}</div>
          </div>
        </div>
        <button class="btn pri" data-act="submitAvail" id="btnXacNhan">
          ${d.submitted_at ? 'Gửi lại' : 'Xác nhận đăng ký'}</button>
        <p class="dim" style="margin:10px 0 0">
          ${dsBp.length > 1
            ? 'Một lần bấm gửi hết cả ba bên, không phải gửi từng bên. '
            : ''}Sửa lại sau khi gửi thì nhớ bấm Gửi lại, không thì quản lý vẫn thấy bản cũ.</p>
      </div>`}
  </div>`;
},

/* Ai đã gửi đăng ký, ai còn im lặng. Đặt ngay đầu màn hình xếp ca vì đây
   là việc phải làm TRƯỚC khi xếp — xếp xong mới phát hiện thiếu đăng ký
   thì phải làm lại từ đầu. */
dangKyStatus(rows){
  if (!rows || !rows.length) return '';
  const chuaGui = rows.filter(r => !r.submitted_at);
  if (!chuaGui.length) return `<div class="card" style="padding:11px 14px">
    <span style="color:var(--ok)">✓</span> Cả ${rows.length} người đã gửi đăng ký ca.
  </div>`;

  return `<div class="card" style="padding:11px 14px;border-color:var(--warn)">
    <b>${chuaGui.length}/${rows.length} người chưa gửi đăng ký</b>
    <div class="slots" style="margin-top:7px">
      ${chuaGui.map(r => `<span class="slot${r.buoi ? '' : ' trong'}">${esc(r.name)}${
         r.buoi ? ` <em>${r.buoi} buổi, chưa bấm gửi</em>` : ''}</span>`).join('')}
    </div>
  </div>`;
},

scheduleGrid(d, ngayXem){
  const tenCa = {}; d.shifts.forEach(s => tenCa[s.id] = s.name);

  const bang = p => {
    const hang = d.shifts.map(s => {
      const o = d.days.map(n => {
        const slot = d.slots.find(x => x.date === n.date
                                    && x.shift_id === s.id
                                    && x.department_id === p.id) || {assigned:[], min_staff:1, available:[]};
        const du    = soNguoi(slot) >= slot.min_staff;
        const ketNguoi = !du && slot.available.length === 0;

        return `<td class="${du ? '' : (ketNguoi ? 'ket' : 'thieu')}${n.date===ngayXem?' xem':''}">
          <button class="o" data-act="day" data-date="${n.date}">
            ${slot.assigned.length
              ? slot.assigned.map(a => `<span${a.dt ? ' class="dt"' : ''}>${a.dt ? '🎓' : ''}${esc(a.name)}</span>`).join('')
              : `<i>${ketNguoi ? 'kẹt' : '—'}</i>`}
          </button></td>`;
      }).join('');
      return `<tr><th>${esc(s.name)}</th>${o}</tr>`;
    }).join('');

    return `<div class="card" style="padding:12px 0 4px">
      <h3 style="padding:0 14px">${esc(p.name)}</h3>
      <div class="tblwrap"><table class="tkb">
        <thead><tr><th></th>
          ${d.days.map(n => `<th class="${n.today?'homnay':''}">
             ${esc(n.label.replace('Thứ ','T').replace('Chủ nhật','CN'))}
             <i>${esc(n.short)}</i></th>`).join('')}
        </tr></thead>
        <tbody>${hang}</tbody>
      </table></div>
    </div>`;
  };

  return d.departments.map(bang).join('');
},

/* Bảng số buổi mỗi người: tuần này (so với giới hạn tối thiểu–tối đa),
   tuần trước, cả tháng đã xếp + số lần chấm công thật trong tháng. */
soBuoi(c, d){
  if (!c || !c.rows) return '';
  const thang = Number(c.month.slice(5, 7));
  const mau = n => (c.min && n < c.min) ? 'bad' : (c.max && n > c.max) ? 'warn' : 'on';
  /* Ai đang đứng buổi nào (mọi bộ phận) — để tô buổi đăng ký nào đã được xếp. */
  const xep = {};
  (d ? d.slots : []).forEach(s => s.assigned.forEach(n => { xep[n.id + '|' + s.date + '|' + s.shift_id] = true; }));
  const tenCa = {}; (d ? d.shifts : []).forEach(s => tenCa[s.id] = s.name);
  const thu = {}; (d ? d.days : []).forEach(n => thu[n.date] = n.label.replace('Thứ ', 'T').replace('Chủ nhật', 'CN'));
  const nhan = k => { const [dt, sid] = k.split('|'); return `${thu[dt] || dt.slice(8) + '/' + dt.slice(5, 7)} ${tenCa[sid] || ''}`; };
  const mo = App.sbMo || {};
  const chiTiet = r => {
    const dk = r.dk || [];
    const tay = Object.keys(xep).filter(k => k.startsWith(r.id + '|')).map(k => k.slice(k.indexOf('|') + 1))
                  .filter(k => !dk.includes(k)).sort();
    return `<tr class="sbct"${mo[r.id] ? '' : ' hidden'}><td colspan="5">
      ${dk.length ? `<div class="dim" style="margin-bottom:4px">Đăng ký rảnh ${dk.length} buổi
          · <span class="sbx on">tô xanh</span> = đã được xếp</div>
        <div class="sbchips">${dk.map(k => `<span class="sbx${xep[r.id + '|' + k] ? ' on' : ''}">${esc(nhan(k))}</span>`).join('')}</div>`
        : '<div class="dim">Chưa đăng ký buổi rảnh nào tuần này.</div>'}
      ${tay.length ? `<div class="dim" style="margin:6px 0 4px">Xếp ngoài đăng ký:</div>
        <div class="sbchips">${tay.map(k => `<span class="sbx tay">${esc(nhan(k))}</span>`).join('')}</div>` : ''}
    </td></tr>`;
  };
  return `<div class="card sobuoi">
    <div class="row" style="margin-bottom:8px"><b class="grow">📊 Số buổi mỗi người</b>
      <span class="dim">${c.min || c.max ? `mỗi tuần ${c.min || 0}–${c.max || '∞'} buổi` : 'chưa đặt giới hạn'}</span></div>
    <div class="tblwrap"><table class="sobuoitbl">
      <thead><tr><th>Nhân viên <span class="dim">(bấm để xem buổi đăng ký)</span></th><th>Tuần này</th><th>Tuần trước</th><th>Tháng ${thang}</th><th>Chấm công T${thang}</th></tr></thead>
      <tbody>${c.rows.map(r => `<tr class="sbdong" data-act="sbMo" data-id="${r.id}">
        <td><span class="sbmui">${mo[r.id] ? '▾' : '▸'}</span> <b>${esc(r.name)}</b>${r.dt ? ' <span class="badge dt">🎓 đào tạo</span>' : ''}${r.free ? ` <span class="dim">· rảnh ${r.free}</span>` : ' <span class="dim">· chưa đăng ký</span>'}</td>
        <td><span class="badge ${r.dt ? '' : mau(r.week)}">${r.week}</span></td>
        <td>${r.prev}</td>
        <td><b>${r.month}</b> buổi</td>
        <td>${r.worked}</td></tr>${chiTiet(r)}`).join('')}</tbody>
    </table></div>
    <details class="gioihan"><summary class="dim">⚙ Giới hạn số buổi mỗi tuần</summary>
      <div class="row" style="gap:8px;margin-top:8px;align-items:flex-end;flex-wrap:wrap">
        <div class="field" style="margin:0"><label>Tối thiểu</label><input id="limMin" type="number" min="0" max="14" value="${c.min}" style="width:80px"></div>
        <div class="field" style="margin:0"><label>Tối đa</label><input id="limMax" type="number" min="0" max="14" value="${c.max}" style="width:80px"></div>
        <button class="btn pri nho" data-act="limSave">Lưu</button>
      </div>
      <p class="dim" style="margin:6px 0 0">Máy xếp giúp lo cho ai cũng đủ tối thiểu trước (người rảnh ít được ưu tiên,
        người rảnh nhiều dời sang ô khác để nhường), rồi mới lấp phần còn lại, không ai quá tối đa;
        ai tuần trước làm nhiều hơn thì tuần này nhường — tự xoay vòng 3 / 4 buổi. Để 0 là không giới hạn.</p>
    </details>
  </div>`;
},

schedule(d, ngayXem){
  const tenCa = {}; d.shifts.forEach(s => tenCa[s.id] = s.name);

  /* Đếm chỗ thủng của cả tuần, hiện ngay trên đầu: đây là câu hỏi duy nhất
     quản lý cần trả lời khi mở màn hình này. */
  const thieu = d.slots.filter(s => soNguoi(s) < s.min_staff);
  const ketNguoi = thieu.filter(s => s.available.length === 0);
  const coCa = d.slots.some(s => s.assigned.length);

  const chip = d.days.map(n => {
    const t = d.slots.filter(s => s.date === n.date && soNguoi(s) < s.min_staff).length;
    return `<button class="chip${n.date===ngayXem?' on':''}${t?' thieu':''}"
             data-act="day" data-date="${n.date}">
       ${esc(n.label.replace('Thứ ','T').replace('Chủ nhật','CN'))}
       ${t ? `<i>${t}</i>` : ''}</button>`;
  }).join('');

  /* Gom theo BỘ PHẬN rồi mới tới ca. Trước đây xếp theo ca nên nó ra
     gym-sáng, đóng-hàng-sáng, barber-sáng, rồi lại gym-chiều — mắt phải
     nhảy qua nhảy lại để trả lời "gym hôm nay đủ người chưa". */
  const oTrongNgay = d.slots.filter(s => s.date === ngayXem);
  const theoBp = d.departments.map(p => ({
    bp: p,
    slots: oTrongNgay.filter(s => s.department_id === p.id)
                     .sort((a, b) => a.shift_id - b.shift_id)
  })).filter(g => g.slots.length);

  const oMotCa = s => {
    const du = soNguoi(s) >= s.min_staff;
    const ten = s.assigned.map(a =>
      `<button class="who" data-act="unassign" data-date="${s.date}"
        data-s="${s.shift_id}" data-p="${s.department_id}" data-e="${a.id}"
        >${a.dt ? '🎓 ' : ''}${esc(a.name)} <em>×</em></button>`).join('');

    const conRanh = s.available.filter(a => !s.assigned.some(x => x.id === a.id));

    return `<div class="oca">
      <div class="row" style="margin-bottom:8px">
        <div class="grow"><b>Ca ${esc(tenCa[s.shift_id]).toLowerCase()}</b></div>
        <span class="badge ${du ? 'on' : (s.available.length ? 'warn' : 'bad')}">
          ${soNguoi(s)}/${s.min_staff}${s.assigned.length > soNguoi(s) ? ' +🎓' : ''}</span>
      </div>
      <div class="slots">${ten || '<span class="dim">chưa ai</span>'}</div>
      ${conRanh.length ? `<div class="slots" style="margin-top:8px">
        ${conRanh.map(a => `<button class="slot add" data-act="assign"
           data-date="${s.date}" data-s="${s.shift_id}" data-p="${s.department_id}"
           data-e="${a.id}">+ ${a.dt ? '🎓 ' : ''}${esc(a.name)}</button>`).join('')}
      </div>` : (du ? '' : `<div class="dim" style="margin-top:8px;color:var(--bad)">
        Không ai đăng ký rảnh ca này.</div>`)}
    </div>`;
  };

  const oCuaNgay = theoBp.map(g => {
    const thieuBp = g.slots.filter(s => soNguoi(s) < s.min_staff).length;
    return `<div class="card grp bpngay">
      <div class="row grphead">
        <span class="dot" style="background:${esc(g.bp.color || 'var(--tx3)')}"></span>
        <div class="grow"><b>${esc(g.bp.name)}</b></div>
        ${thieuBp ? `<span class="badge warn">thiếu ${thieuBp} ca</span>`
                  : '<span class="badge on">đủ người</span>'}
      </div>
      <div class="ocas">${g.slots.map(oMotCa).join('')}</div>
    </div>`;
  }).join('');

  return `<div class="wrap wide">
    <div class="row" style="margin-bottom:4px">
      <div class="grow"><h2>Xếp ca</h2></div>
      <button class="badge" data-act="week" data-d="-7">‹</button>
      <button class="badge" data-act="week" data-d="7">›</button>
    </div>
    <p class="dim" style="margin:0 0 12px">
      Tuần ${esc(d.days[0].short)} – ${esc(d.days[6].short)}
      ${d.published ? ' · <span style="color:var(--ok)">đã chốt</span>' : ' · nháp'}</p>

    <div class="stats">
      <div class="stat"><div class="n"${thieu.length?' style="color:var(--warn)"':''}>${thieu.length}</div>
        <div class="l">Ô còn thiếu người</div></div>
      <div class="stat"><div class="n"${ketNguoi.length?' style="color:var(--bad)"':''}>${ketNguoi.length}</div>
        <div class="l">Không ai rảnh</div></div>
    </div>

    ${Views.dangKyStatus(d.submits)}

    ${Views.soBuoi(d.counts, d)}

    ${!d.published && d.days[6].date >= ngayVN(new Date()) ? `<div class="row xepnut" style="gap:8px;flex-wrap:wrap;margin-bottom:12px">
      ${thieu.length ? `<button class="btn" data-act="auto">Máy xếp giúp những ô còn trống</button>` : ''}
      ${coCa ? `<button class="btn" data-act="autoLai">🔄 Xoá &amp; xếp lại</button>
                <button class="btn nho" data-act="xoaTuan">🗑 Xoá ca tuần này</button>` : ''}
    </div>
    ${coCa && d.days.some(n => n.today) ? '<p class="dim" style="margin:-4px 0 12px">Tuần đang chạy: hai nút xoá chỉ đụng ca <b>chưa tới giờ</b>, ca đã qua giữ nguyên.</p>' : ''}` : ''}

    ${Views.scheduleGrid(d, ngayXem)}

    <h3 style="margin:20px 0 8px;font-size:15px">Sửa từng ngày</h3>
    <div class="chips">${chip}</div>
    ${oCuaNgay}

    <button class="btn ${d.published ? '' : 'pri'}" data-act="${d.published ? 'unpublish' : 'publish'}"
            style="margin-top:6px">
      ${d.published ? 'Mở lại để sửa' : 'Chốt lịch tuần này'}</button>
    <p class="dim" style="margin-top:10px">
      ${d.published
        ? 'Đã chốt: nhân viên xem được ca của mình và không sửa đăng ký rảnh nữa.'
        : 'Chốt xong nhân viên mới thấy ca của mình.'}</p>
  </div>`;
},

/* Máy này cứ thoát ra là mất đăng nhập: chỉ đúng cách sửa của loại máy đó. */
giuDangNhap(n){
  const ua = navigator.userAgent, ios = /iPhone|iPad|iPod/.test(ua);
  const trong = /Zalo|FBAN|FBAV|Instagram/i.test(ua);
  const web = esc(location.host);
  return `<div class="card giudn">
    <b>📌 Máy này không nhớ đăng nhập</b>
    <p>Tuần này bạn đã phải đăng nhập ${n} lần trên máy này. ${trong ? 'Bạn đang mở web bên trong Zalo / Facebook, thoát ra là mất.'
      : `Thường là do mở web trong tab ${ios ? 'Riêng tư' : 'Ẩn danh'}, hoặc bấm link từ trong Zalo.`}</p>
    <p><b>Cách sửa một lần:</b> ${ios
      ? `mở <b>Safari</b> (tab thường) → vào <b>${web}</b> → nút Chia sẻ (ô vuông có mũi tên lên) → <b>Thêm vào MH chính</b>.`
      : `mở <b>Chrome</b> (tab thường) → vào <b>${web}</b> → nút ⋮ ở góc trên → <b>Thêm vào Màn hình chính</b>.`}
      Sau đó bấm biểu tượng VT Gym ngoài màn hình, đăng nhập một lần là xong.</p>
    <button class="btn ghost nho" data-act="giuXong">Đã hiểu</button></div>`;
},

/* ---------------- trang gom các mục ít dùng ---------------- */
more(){
  const vai = API.user.role, ql = API.isManager(), quay = vai === 'counter';
  const toi = [
    ql && ['home', '⏱', 'Chấm công'],
    ql && ['me', '📋', 'Công của tôi'],
    /* Máy quầy không có lương, cũng không có mật khẩu để đổi — chỉ chủ biết. */
    !quay && ['luongToi', '💰', 'Lương của tôi'],
    !quay && ['doiMatKhau', '🔑', 'Đổi mật khẩu'],
  ];
  /* Xếp theo VIỆC chứ không xếp một dãy: hai mươi mấy dòng liền nhau thì lần
     nào cũng phải dò từ trên xuống. Chủ mở app là xem tiền và người, phần
     "của tôi" để cuối; quản lý còn phải tự chấm công nên để đầu. */
  const nhom = ql ? [
    ['Của tôi', toi],
    ['Quầy & tiền', [
      ['revenue', '📈', 'Doanh thu'], ['closeDay', '🗂', 'Lịch sử chốt ca'], ['debts', '📒', 'Công nợ khách'],
      ['goods', '🥤', 'Hàng hoá · kho'], ['packs', '🎫', 'Gói tập · dịch vụ']]],
    ['Hội viên', [
      ['nhacHan', '⏰', 'Nhắc gia hạn'], ['cards', '🎓', 'Duyệt thẻ HSSV'],
      ['vanTay', '🖐', 'Máy vân tay'], ['fpOld', '♻️', 'Vân tay lấy lại']]],
    ['Nhân viên & lương', [
      ['timesheet', '📊', 'Bảng công'], ['payroll', '💵', 'Bảng lương'], ['ngoaiLuong', '🧴', 'Việc ngoài luồng'],
      ['staff', '👤', 'Nhân viên'], ['depts', '🏷', 'Bộ phận']]],
    ['Phòng tập', [['soTay', '📖', 'Sổ tay · hỏi đáp'], ['baoHanh', '🔧', 'Sửa · bảo hành']]],
    ['Hệ thống', [['settings', '⚙️', 'Cài đặt'], vai === 'owner' && ['saoLuu', '💾', 'Sao lưu dữ liệu'], ['loiLog', '🩺', 'Lỗi trên app']]],
  ] : [['', [['soTay', '📖', 'Sổ tay · hỏi đáp'], quay && ['vanTay', '🖐', 'Máy vân tay'], ...toi]]];
  if (vai === 'owner') nhom.push(nhom.shift());

  return `<div class="wrap">
    <h2>Thêm</h2>
    <p class="dim" style="margin:2px 0 4px">${esc(API.user.name)}</p>
    ${nhom.map(([ten, ds]) => `${ten ? `<h3 class="mucten">${ten}</h3>` : ''}
      <div class="mucluoi">${ds.filter(Boolean).map(m => `<button class="mucnut" data-act="tab" data-id="${m[0]}">
        <span aria-hidden="true">${m[1]}</span><b>${m[2]}</b></button>`).join('')}</div>`).join('')}
    ${quay ? `<p class="dim" style="margin:14px 0 8px">Máy tính ở quầy giữ đăng nhập mãi, không cần đăng nhập lại mỗi ngày.
        Muốn đăng xuất phải có số + mật khẩu của chủ / quản lý — nhân viên bấm nhầm không sao.</p>
      <details class="card quayout">
        <summary>Đăng xuất máy quầy <span class="dim">(cần chủ / quản lý)</span></summary>
        <form id="quayOutForm" style="margin-top:10px">
          <div class="field"><label>Số điện thoại chủ / quản lý</label>
            <input name="phone" type="tel" inputmode="numeric" autocomplete="off" required></div>
          <div class="field"><label>Mật khẩu</label>
            <input name="password" type="password" autocomplete="off" required></div>
          <button class="btn ghost" type="submit" style="color:var(--bad)">Đăng xuất máy quầy</button>
        </form>
      </details>`
    : `<button class="btn ghost" data-act="logout" style="margin-top:14px">Đăng xuất</button>`}
  </div>`;
},

/* ---------------- màn hình mã ở quầy ---------------- */
/* mayCoDinh = chiếc máy cắm ở quầy, vào bằng khoá riêng chứ không đăng nhập.
   Máy đó không có chỗ nào để quay về, nên bỏ luôn nút Đóng — bấm nhầm một
   cái là cả quán không chấm công được cho tới khi có người tới mở lại. */
kiosk(mayCoDinh){
  return `<div class="kiosk">
    <div class="muted">Mã chấm công</div>
    <div class="code" id="kioskCode">——————</div>
    <div class="bar"><i id="kioskBar" style="width:100%"></i></div>
    <div class="dim" id="kioskLoi">Mã tự đổi 30 giây một lần</div>
    ${mayCoDinh ? '' : `<button class="btn ghost" data-act="back"
       style="max-width:220px;margin-top:20px">Đóng</button>`}
  </div>`;
}

};
