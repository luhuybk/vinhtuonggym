-- ============================================================
--  shift-hub — cấu trúc cơ sở dữ liệu
--
--  Hai nửa của app nằm ở hai nhóm bảng tách rời nhau:
--
--    attendance  — giờ VÀO/RA thật, do server ghi. Đây là nguồn sự
--                  thật để tính công. Không ai gõ tay vào đây được.
--    assignments — lịch đã xếp, chỉ để biết hôm đó ai trực bộ phận nào.
--
--  Cố tình KHÔNG ràng buộc cứng hai bảng: nhân viên làm bù, đổi ca cho
--  nhau hay vào sớm về muộn thì công vẫn tính đúng theo giờ thực tế.
-- ============================================================

PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

/* ---------------- người và bộ phận ---------------- */

CREATE TABLE IF NOT EXISTS employees (
  id          INTEGER PRIMARY KEY,
  name        TEXT    NOT NULL,
  phone       TEXT,                          -- dùng để đăng nhập
  pin_hash    TEXT    NOT NULL,              -- PIN 6 số, băm bằng password_hash()
  role        TEXT    NOT NULL DEFAULT 'staff',  -- 'staff' | 'manager' | 'owner'
  rate        REAL    NOT NULL DEFAULT 0,    -- hệ số: tiền một giờ công, đơn vị nghìn đồng
  active      INTEGER NOT NULL DEFAULT 1,    -- nghỉ việc thì tắt, KHÔNG xoá — còn dữ liệu công cũ
  created_at  INTEGER NOT NULL,
  UNIQUE(phone)
);

CREATE TABLE IF NOT EXISTS departments (
  id      INTEGER PRIMARY KEY,
  name    TEXT NOT NULL UNIQUE,              -- gym, đóng hàng, barber...
  color   TEXT,                              -- màu hiển thị trên lưới lịch
  sort    INTEGER NOT NULL DEFAULT 0
);

/* Một người thuộc nhiều bộ phận — barber rảnh vẫn phụ đóng hàng được.
   Khoá cứng một người một bộ phận là lúc thiếu người sẽ bí. */
CREATE TABLE IF NOT EXISTS employee_departments (
  employee_id   INTEGER NOT NULL REFERENCES employees(id)   ON DELETE CASCADE,
  department_id INTEGER NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  PRIMARY KEY (employee_id, department_id)
);

/* ---------------- chấm công ---------------- */

/* Một dòng = một lần vào ca. clock_out_at còn NULL nghĩa là đang trong ca.
   Mọi mốc thời gian là unix timestamp do server sinh — không nhận giờ từ máy
   người dùng, vì đổi giờ hệ thống trên điện thoại là chuyện 5 giây. */
CREATE TABLE IF NOT EXISTS attendance (
  id             INTEGER PRIMARY KEY,
  employee_id    INTEGER NOT NULL REFERENCES employees(id),
  work_date      TEXT    NOT NULL,           -- 'YYYY-MM-DD' theo giờ VN, để gom báo cáo
  clock_in_at    INTEGER NOT NULL,
  clock_out_at   INTEGER,
  department_id  INTEGER REFERENCES departments(id),

  -- bằng chứng lúc vào
  in_method      TEXT,                       -- 'qr' | 'code' | 'manual'
  in_code_window INTEGER,                    -- cửa sổ 30s của mã đã dùng, chặn xài lại
  in_lat         REAL,
  in_lng         REAL,
  in_dist_m      INTEGER,                    -- khoảng cách tới quán, mét
  in_photo       TEXT,                       -- tên file selfie trong data/photos/
  in_ip          TEXT,

  -- bằng chứng lúc ra
  out_method     TEXT,
  out_code_window INTEGER,
  out_lat        REAL,
  out_lng        REAL,
  out_dist_m     INTEGER,
  out_photo      TEXT,
  out_ip         TEXT,

  /* Cờ cảnh báo, ngăn cách bằng dấu phẩy. Không chặn nhân viên — chỉ tô đỏ
     cho quản lý nhìn: NO_CLOCK_OUT, FAR_AWAY, EDITED, TOO_LONG, DUPLICATE */
  flags          TEXT NOT NULL DEFAULT '',
  note           TEXT,
  created_at     INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_att_emp_date ON attendance(employee_id, work_date);
CREATE INDEX IF NOT EXISTS idx_att_date     ON attendance(work_date);
/* Chặn ở tầng CSDL: một người không thể có hai ca đang mở cùng lúc. */
CREATE UNIQUE INDEX IF NOT EXISTS idx_att_open
  ON attendance(employee_id) WHERE clock_out_at IS NULL;

/* Sửa giờ không ghi đè lên attendance mà đi qua đây: quản lý duyệt xong
   mới áp dụng, và giữ nguyên vết ai sửa, sửa gì, vì sao. Đây là thứ Google
   Sheet không có — sửa xong không ai biết đã từng khác. */
CREATE TABLE IF NOT EXISTS attendance_edits (
  id            INTEGER PRIMARY KEY,
  attendance_id INTEGER NOT NULL REFERENCES attendance(id) ON DELETE CASCADE,
  requested_by  INTEGER NOT NULL REFERENCES employees(id),
  field         TEXT    NOT NULL,            -- 'clock_in_at' | 'clock_out_at'
  old_value     INTEGER,
  new_value     INTEGER,
  reason        TEXT    NOT NULL,
  status        TEXT    NOT NULL DEFAULT 'pending',  -- pending | approved | rejected
  decided_by    INTEGER REFERENCES employees(id),
  decided_at    INTEGER,
  created_at    INTEGER NOT NULL
);

/* ---------------- xếp lịch ---------------- */

/* Ca chỉ để xếp việc và nhắc giờ. Công vẫn tính theo attendance. */
CREATE TABLE IF NOT EXISTS shifts (
  id         INTEGER PRIMARY KEY,
  name       TEXT NOT NULL,                  -- 'Sáng', 'Chiều'
  start_time TEXT NOT NULL,                  -- 'HH:MM'
  end_time   TEXT NOT NULL,
  sort       INTEGER NOT NULL DEFAULT 0,
  active     INTEGER NOT NULL DEFAULT 1
);

/* Nhân viên báo rảnh cho tuần tới. Có bản ghi = rảnh.

   department_id = 0 nghĩa là "bộ phận nào cũng được". Người làm được cả gym
   lẫn barber cần nói rõ tuần này nhận bên nào, nên một buổi có thể có nhiều
   dòng — khoá duy nhất vì thế phải tính cả bộ phận. Dùng 0 chứ không dùng
   NULL: SQLite coi mỗi NULL là một giá trị khác nhau, nên khoá duy nhất có
   NULL sẽ không chặn được dòng trùng. */
CREATE TABLE IF NOT EXISTS availability (
  id            INTEGER PRIMARY KEY,
  employee_id   INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  work_date     TEXT    NOT NULL,
  shift_id      INTEGER NOT NULL REFERENCES shifts(id) ON DELETE CASCADE,
  department_id INTEGER NOT NULL DEFAULT 0,
  note          TEXT,
  created_at    INTEGER NOT NULL,
  UNIQUE(employee_id, work_date, shift_id, department_id)
);

/* Yêu cầu nhân sự cho từng ô lịch. Thiếu dòng nào thì lấy mặc định 1 người. */
CREATE TABLE IF NOT EXISTS slot_requirements (
  work_date     TEXT    NOT NULL,            -- '*' = áp dụng cho mọi ngày
  shift_id      INTEGER NOT NULL REFERENCES shifts(id) ON DELETE CASCADE,
  department_id INTEGER NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  min_staff     INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (work_date, shift_id, department_id)
);

/* Lịch đã xếp. draft = đang sắp, published = đã chốt và nhân viên thấy được. */
CREATE TABLE IF NOT EXISTS assignments (
  id            INTEGER PRIMARY KEY,
  work_date     TEXT    NOT NULL,
  shift_id      INTEGER NOT NULL REFERENCES shifts(id),
  department_id INTEGER NOT NULL REFERENCES departments(id),
  employee_id   INTEGER NOT NULL REFERENCES employees(id),
  status        TEXT    NOT NULL DEFAULT 'draft',
  created_at    INTEGER NOT NULL,
  UNIQUE(work_date, shift_id, department_id, employee_id)
);

CREATE INDEX IF NOT EXISTS idx_asg_date ON assignments(work_date);

/* ---------------- hệ thống ---------------- */

/* Phiên đăng nhập. Token băm trước khi lưu — lộ file CSDL cũng không
   đăng nhập hộ được. */
CREATE TABLE IF NOT EXISTS sessions (
  token_hash  TEXT    PRIMARY KEY,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  created_at  INTEGER NOT NULL,
  last_seen   INTEGER NOT NULL,
  user_agent  TEXT
);

/* Vết mọi hành động nhạy cảm: sửa giờ, chốt lịch, thêm/tắt nhân viên. */
CREATE TABLE IF NOT EXISTS audit_log (
  id          INTEGER PRIMARY KEY,
  employee_id INTEGER REFERENCES employees(id),
  action      TEXT    NOT NULL,
  detail      TEXT,
  ip          TEXT,
  created_at  INTEGER NOT NULL
);

/* Cấu hình đổi được từ giao diện: toạ độ quán, bán kính, bắt buộc selfie,
   giờ chốt đăng ký rảnh, mã bot Telegram... */
CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT
);

/* Đếm lượt gõ sai PIN. PIN chỉ 6 số — một triệu tổ hợp, máy dò hết trong
   vài phút nếu cho thử thoải mái. Băm mạnh không cứu được chuyện đó, chặn
   ở cửa mới cứu được: sai 5 lần thì khoá số điện thoại đó 5 phút. */
CREATE TABLE IF NOT EXISTS login_attempts (
  phone       TEXT    NOT NULL,
  ip          TEXT    NOT NULL,
  failed      INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER NOT NULL DEFAULT 0,
  last_try    INTEGER NOT NULL,
  PRIMARY KEY (phone, ip)
);

/* Nhân viên bấm "Xác nhận" xong mới coi như đã đăng ký ca tuần đó. Trước
   khi bấm thì các ô đã tick chỉ là bản nháp của riêng họ — quản lý cần
   biết ai đã chốt, ai còn đang phân vân, để mà đi nhắc. */
CREATE TABLE IF NOT EXISTS availability_submits (
  employee_id  INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  week_start   TEXT    NOT NULL,
  submitted_at INTEGER NOT NULL,
  PRIMARY KEY (employee_id, week_start)
);

/* Bảng lương: mỗi dòng là một khoản, cộng lại thành lương tháng.

   Cố ý để dạng "dòng tự do" thay vì cột cứng (lương cứng, thâm niên,
   thưởng…) — vì khoản phát sinh ở quán không bao giờ liệt kê hết được, và
   thêm một cột vào cơ sở dữ liệu thì khó hơn thêm một dòng rất nhiều.

   source = 'hours' : giá trị lấy thẳng từ tổng giờ công tháng đó, tự cập
                      nhật khi nhân viên chấm thêm ca.
   source = 'manual': người nhập tự điền cả giá trị lẫn hệ số.
   Thành tiền luôn là giá trị × hệ số. */
CREATE TABLE IF NOT EXISTS payroll_items (
  id          INTEGER PRIMARY KEY,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  month       TEXT    NOT NULL,          -- 'YYYY-MM'
  label       TEXT    NOT NULL,
  source      TEXT    NOT NULL DEFAULT 'manual',
  qty         REAL    NOT NULL DEFAULT 0,
  rate        REAL    NOT NULL DEFAULT 0,
  note        TEXT    NOT NULL DEFAULT '',
  sort        INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pay_emp_month ON payroll_items(employee_id, month);

/* Hệ số riêng cho từng bộ phận. Một người trực gym và cắt tóc thì hai việc
   đó không cùng một giá, mà employees.rate chỉ giữ được một con số.

   Không có dòng ở đây thì lấy employees.rate làm mặc định — người chỉ làm
   một bên không phải khai gì thêm. */
CREATE TABLE IF NOT EXISTS employee_rates (
  employee_id   INTEGER NOT NULL REFERENCES employees(id)   ON DELETE CASCADE,
  department_id INTEGER NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  rate          REAL    NOT NULL DEFAULT 0,
  PRIMARY KEY (employee_id, department_id)
);

/* ============================================================
   VĨNH TƯỜNG GYM — hội viên, gói tập, quầy bán hàng, chốt ca
   ============================================================

   Tiền ở mấy bảng dưới đây lưu bằng ĐỒNG, số nguyên (265000), khác với
   hệ số lương ở trên tính bằng nghìn. Đếm két là đếm từng tờ tiền thật,
   lệch một nghìn cũng phải thấy được.

   close_id ở sales / memberships / expenses:
     NULL = tiền đang nằm trong két của ca CHƯA chốt
     >0   = đã chốt trong lần chốt ca đó
     0    = không đi qua két (hội viên nhập từ danh sách cũ, không thu tiền)
   Chốt ca = gom mọi dòng NULL lại thành một lần chốt. Không phải đoán
   "giao dịch này thuộc ca nào" theo giờ — ca sáng chốt trễ mười phút
   thì mười phút đó vẫn thuộc đúng cái két đang đếm. */

CREATE TABLE IF NOT EXISTS members (
  id           INTEGER PRIMARY KEY,
  name         TEXT    NOT NULL,
  name_kd      TEXT    NOT NULL DEFAULT '',  -- tên bỏ dấu, chữ thường: gõ "nguyen van a" vẫn ra
  phone        TEXT    NOT NULL DEFAULT '',
  fp_code      TEXT    NOT NULL DEFAULT '',  -- số thứ tự trên máy vân tay, nếu có
  kind         TEXT    NOT NULL DEFAULT '',  -- '' | 'de' | 'kho'
  no_fp        INTEGER NOT NULL DEFAULT 0,   -- 1 = không quét được / không chịu quét vân tay
  note         TEXT    NOT NULL DEFAULT '',
  /* Hai cột dưới chép từ gói có ngày hết hạn xa nhất, để tìm và lọc
     "sắp hết hạn" khỏi phải gộp bảng memberships mỗi lần gõ một chữ. */
  end_date     TEXT    NOT NULL DEFAULT '',  -- '' = chưa đăng ký gói nào
  package_name TEXT    NOT NULL DEFAULT '',
  hold_from    TEXT    NOT NULL DEFAULT '',  -- lần bảo lưu gần nhất, để danh sách hiện "đang bảo lưu"
  hold_to      TEXT    NOT NULL DEFAULT '',
  created_by   INTEGER,
  created_at   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mem_end   ON members(end_date);
CREATE INDEX IF NOT EXISTS idx_mem_phone ON members(phone);

/* Hai loại trong cùng một bảng, vì cách bán y như nhau (tên, số ngày, giá):
     kind = 'goi'      gói tập: 1 tháng, 3 tháng, HSSV…
            'baoluu'   dịch vụ bảo lưu: tạm dừng N ngày, hạn lùi ra N ngày
            'congngay' dịch vụ cộng ngày: cộng dồn, tặng buổi tập…
   days_text giữ nguyên cách chủ gõ ("31+30+31+7") để nhìn lại còn hiểu vì
   sao gói 3 tháng là 99 ngày. */
CREATE TABLE IF NOT EXISTS packages (
  id     INTEGER PRIMARY KEY,
  name   TEXT    NOT NULL,
  kind   TEXT    NOT NULL DEFAULT 'goi',
  days   INTEGER NOT NULL,                   -- 1 tháng = 31 ngày, theo lệ của quán
  days_text TEXT NOT NULL DEFAULT '',
  price  INTEGER NOT NULL DEFAULT 0,
  sort   INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  grp    TEXT    NOT NULL DEFAULT ''          -- tên mục: "Khách thường", "Học sinh sinh viên"…
);

/* Mục lớn để xếp hàng hoá (kind = 'sp') và gói tập (kind = 'goi').

   Món và gói trỏ tới mục bằng TÊN (products.category, packages.grp) chứ
   không bằng số: cả app đang đọc products.category dạng chữ, đổi sang số
   là phải sửa mọi chỗ. Đổi tên mục thì đổi luôn chữ ở các món trong cùng
   một lượt ghi. Bảng này chỉ giữ thứ tự của mục — kéo thả là đổi sort. */
CREATE TABLE IF NOT EXISTS catalog_groups (
  id    INTEGER PRIMARY KEY,
  kind  TEXT    NOT NULL,
  name  TEXT    NOT NULL,
  sort  INTEGER NOT NULL DEFAULT 0,
  UNIQUE(kind, name)
);

/* Một lần đăng ký / gia hạn. Tên gói, số ngày và giá được CHÉP vào đây
   chứ không chỉ trỏ sang packages: mai tăng giá gói tháng lên 350k thì
   người đã đóng 320k hôm qua vẫn phải ghi 320k.

   end_date là ngày gói HẾT TÁC DỤNG: bắt đầu 01/11 + 31 ngày = 02/12,
   tập được từ 01/11 tới hết 01/12 — đúng 31 ngày. */
CREATE TABLE IF NOT EXISTS memberships (
  id           INTEGER PRIMARY KEY,
  member_id    INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  package_id   INTEGER,
  package_name TEXT    NOT NULL,
  kind         TEXT    NOT NULL DEFAULT 'goi', -- như packages.kind
  days         INTEGER NOT NULL DEFAULT 0,
  /* Bảo lưu: khách nghỉ từ hold_from tới hold_to. Dòng này vẫn nối vào
     cuối hạn (start_date → end_date) như mọi dòng khác, nên "hạn xa nhất"
     luôn đúng; hai cột hold_* chỉ để biết khách đang nghỉ hay đang tập. */
  hold_from    TEXT    NOT NULL DEFAULT '',
  hold_to      TEXT    NOT NULL DEFAULT '',
  start_date   TEXT    NOT NULL DEFAULT '',
  end_date     TEXT    NOT NULL,
  price        INTEGER NOT NULL DEFAULT 0,
  method       TEXT    NOT NULL DEFAULT 'cash',   -- cash | transfer | import
  employee_id  INTEGER REFERENCES employees(id),
  close_id     INTEGER,
  note         TEXT    NOT NULL DEFAULT '',
  created_at   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ms_member ON memberships(member_id);
CREATE INDEX IF NOT EXISTS idx_ms_close  ON memberships(close_id);

CREATE TABLE IF NOT EXISTS products (
  id         INTEGER PRIMARY KEY,
  name       TEXT    NOT NULL,
  category   TEXT    NOT NULL DEFAULT 'Khác',
  price      INTEGER NOT NULL DEFAULT 0,
  cost       INTEGER NOT NULL DEFAULT 0,     -- giá nhập, để tính lãi; 0 = chưa khai
  stock      INTEGER NOT NULL DEFAULT 0,     -- được âm: âm nghĩa là phải kiểm kho lại
  sell       INTEGER NOT NULL DEFAULT 1,     -- 0 = đồ dùng của quán (khăn, chìa khoá tủ…), không bán
  count_shift INTEGER NOT NULL DEFAULT 1,    -- 1 = đếm mỗi lần nhận ca / chốt ca
  sort       INTEGER NOT NULL DEFAULT 0,
  active     INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sales (
  id          INTEGER PRIMARY KEY,
  employee_id INTEGER REFERENCES employees(id),
  total       INTEGER NOT NULL,
  method      TEXT    NOT NULL DEFAULT 'cash',
  close_id    INTEGER,
  note        TEXT    NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sale_close ON sales(close_id);
CREATE INDEX IF NOT EXISTS idx_sale_time  ON sales(created_at);

/* Giá và giá nhập cũng chép vào từng dòng, cùng lý do như gói tập. */
CREATE TABLE IF NOT EXISTS sale_items (
  id         INTEGER PRIMARY KEY,
  sale_id    INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
  product_id INTEGER,
  name       TEXT    NOT NULL,
  price      INTEGER NOT NULL,
  cost       INTEGER NOT NULL DEFAULT 0,
  qty        INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_si_sale ON sale_items(sale_id);

/* Tiền lấy từ két ra trong ca: mua đá, mua nước lau sàn... Không ghi chỗ
   này thì lúc chốt két lúc nào cũng "thiếu", và thiếu mãi thì không ai
   còn tin con số chênh lệch nữa. */
CREATE TABLE IF NOT EXISTS expenses (
  id          INTEGER PRIMARY KEY,
  employee_id INTEGER REFERENCES employees(id),
  amount      INTEGER NOT NULL,
  reason      TEXT    NOT NULL DEFAULT '',
  close_id    INTEGER,
  created_at  INTEGER NOT NULL,
  kind        TEXT    NOT NULL DEFAULT 'chi'   -- chi | thu (tiền ngoài luồng bỏ vào) | dc (chủ chỉnh tiền đầu ca, có dấu)
);
CREATE INDEX IF NOT EXISTS idx_exp_close ON expenses(close_id);

/* Nhập hàng và kiểm kho. Bán hàng tự trừ tồn, không ghi ở đây. */
CREATE TABLE IF NOT EXISTS stock_moves (
  id          INTEGER PRIMARY KEY,
  product_id  INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  kind        TEXT    NOT NULL,              -- nhap | kiem
  qty         INTEGER NOT NULL,              -- nhập: số thêm vào; kiểm: chênh lệch so với máy
  note        TEXT    NOT NULL DEFAULT '',
  employee_id INTEGER REFERENCES employees(id),
  created_at  INTEGER NOT NULL
);

/* Một lần chốt ca. Mọi con số được CHỤP LẠI lúc chốt, không tính lại về
   sau — chốt xong mà ai đó xoá một đơn thì biên bản chốt vẫn phải giữ
   đúng thứ người đếm két đã thấy hôm đó. */
CREATE TABLE IF NOT EXISTS shift_closes (
  id              INTEGER PRIMARY KEY,
  work_date       TEXT    NOT NULL,
  shift_id        INTEGER,
  shift_name      TEXT    NOT NULL DEFAULT '',
  employee_id     INTEGER REFERENCES employees(id),
  opened_at       INTEGER,
  closed_at       INTEGER NOT NULL,
  opening_cash    INTEGER NOT NULL DEFAULT 0,  -- tiền ca trước để lại trong két
  sales_cash      INTEGER NOT NULL DEFAULT 0,
  sales_transfer  INTEGER NOT NULL DEFAULT 0,
  member_cash     INTEGER NOT NULL DEFAULT 0,
  member_transfer INTEGER NOT NULL DEFAULT 0,
  expense_cash    INTEGER NOT NULL DEFAULT 0,
  income_cash     INTEGER NOT NULL DEFAULT 0,  -- thu vào két ngoài bán hàng
  adjust_cash     INTEGER NOT NULL DEFAULT 0,  -- chủ chỉnh tiền đầu ca (có dấu)
  expected_cash   INTEGER NOT NULL DEFAULT 0,
  counted_cash    INTEGER NOT NULL DEFAULT 0,
  diff            INTEGER NOT NULL DEFAULT 0,  -- đếm được − phải có; âm là thiếu
  handover_cash   INTEGER NOT NULL DEFAULT 0,  -- để lại két cho ca sau
  open_adjust     INTEGER NOT NULL DEFAULT 0,  -- lệch lúc nhận ca (đã tính vào "phải có")
  float_cash      INTEGER NOT NULL DEFAULT 0,  -- tiền mặc định trong két lúc chốt (để biết có để lại đủ không)
  mid             INTEGER NOT NULL DEFAULT 0,  -- 1 = bàn giao giữa ca (người khác làm tiếp đúng ca này)
  rut             INTEGER NOT NULL DEFAULT 0,  -- 1 = quản lý rút két cuối ngày (không phải ca); handover = tiền mặc định để lại
  note            TEXT    NOT NULL DEFAULT ''
);

/* Biên bản đếm khi giao ca.

     kind = 'open'  — NHẬN ca: người vào ca đếm tiền trong két và hàng trên
                      kệ, đối chiếu với thứ ca trước bàn giao.
            'close' — CHỐT ca: đếm lại y như vậy trước khi về.

   Lệch lúc NHẬN ca là lệch của khoảng giữa hai ca, không phải của người vừa
   vào — nên nó được cộng vào "phải có" của két (open_adjust), và tồn kho
   được đặt lại theo số đếm. Nhờ vậy lúc chốt ca, chênh lệch chỉ còn là
   chênh lệch của chính ca đó, không ai phải gánh lỗi của ca trước.

   close_id như các bảng két: NULL khi ca chưa chốt, chốt xong gắn số. */
CREATE TABLE IF NOT EXISTS shift_checks (
  id            INTEGER PRIMARY KEY,
  kind          TEXT    NOT NULL,
  close_id      INTEGER,
  work_date     TEXT    NOT NULL,
  shift_id      INTEGER,
  shift_name    TEXT    NOT NULL DEFAULT '',
  employee_id   INTEGER REFERENCES employees(id),
  at            INTEGER NOT NULL,
  cash_expected INTEGER NOT NULL DEFAULT 0,
  cash_counted  INTEGER NOT NULL DEFAULT 0,
  note          TEXT    NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_chk_close ON shift_checks(close_id);

CREATE TABLE IF NOT EXISTS shift_check_items (
  check_id   INTEGER NOT NULL REFERENCES shift_checks(id) ON DELETE CASCADE,
  product_id INTEGER,
  name       TEXT    NOT NULL,
  expected   INTEGER NOT NULL,
  counted    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_chki ON shift_check_items(check_id);
CREATE INDEX IF NOT EXISTS idx_close_date ON shift_closes(work_date);

/* ---------------- đợt 4: tập quá hạn, công nợ, thẻ HSSV ---------------- */

/* Khách hết hạn vẫn được tập thử tối đa 3 lần (lễ tân nhắc gia hạn). Mỗi
   ngày một dòng. Lần gia hạn sau, gói tính từ ngày tập quá hạn ĐẦU TIÊN —
   những lần đã tập đó nằm trong gói mới. "Đang quá hạn" = các dòng có
   day >= members.end_date; gia hạn xong end_date lùi ra sau nên các dòng
   cũ tự hết tính, không cần xoá. extra = 1 là quản lý cho tập quá số lần. */
CREATE TABLE IF NOT EXISTS overdue_visits (
  id          INTEGER PRIMARY KEY,
  member_id   INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  day         TEXT    NOT NULL,
  employee_id INTEGER,
  extra       INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL,
  UNIQUE(member_id, day)
);

/* Khách quen trả nợ. Tiền trả nợ đi vào két của ca đang mở như mọi khoản
   thu khác (close_id NULL → chốt ca gắn số). Còn nợ = tổng đơn bán
   method 'debt' của khách − tổng các lần trả. */
CREATE TABLE IF NOT EXISTS debt_payments (
  id          INTEGER PRIMARY KEY,
  member_id   INTEGER NOT NULL REFERENCES members(id),
  amount      INTEGER NOT NULL,
  method      TEXT    NOT NULL DEFAULT 'cash',
  employee_id INTEGER REFERENCES employees(id),
  close_id    INTEGER,
  note        TEXT    NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_dp_member ON debt_payments(member_id);
CREATE INDEX IF NOT EXISTS idx_dp_close  ON debt_payments(close_id);

/* Ảnh thẻ học sinh / sinh viên lễ tân chụp khi bán gói HSSV, chờ quản lý
   duyệt. Ảnh lưu thẳng trong CSDL (đã thu nhỏ ~150KB ở máy quầy) — vài
   trăm khách thì chỉ vài chục MB, khỏi lo thư mục ảnh lộ ra ngoài web. */
CREATE TABLE IF NOT EXISTS member_cards (
  id            INTEGER PRIMARY KEY,
  member_id     INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  membership_id INTEGER,
  photo         TEXT    NOT NULL,                     -- '' khi ảnh gửi qua nhóm Zalo
  via           TEXT    NOT NULL DEFAULT 'app',       -- app | zalo
  status        TEXT    NOT NULL DEFAULT 'pending',   -- pending | ok | rejected
  valid_until   TEXT    NOT NULL DEFAULT '',
  note          TEXT    NOT NULL DEFAULT '',
  employee_id   INTEGER,
  reviewed_by   INTEGER,
  reviewed_at   INTEGER,
  created_at    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_card_member ON member_cards(member_id);

/* Bảng lương đã cho nhân viên xem ("Lương của tôi"). Lưu NGUYÊN bảng lúc
   bấm gửi, không tính lại: chấm công sửa sau đó thì nhân viên vẫn thấy đúng
   con số chủ đã duyệt, tới khi chủ gửi lại. sig = dấu của bảng lúc gửi, để
   màn của chủ biết "đã sửa sau khi gửi". */
CREATE TABLE IF NOT EXISTS payroll_published (
  employee_id  INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  month        TEXT    NOT NULL,
  data         TEXT    NOT NULL,
  total        REAL    NOT NULL DEFAULT 0,
  sig          TEXT    NOT NULL DEFAULT '',
  published_at INTEGER NOT NULL,
  published_by INTEGER,
  seen_at      INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (employee_id, month)
);

/* Ảnh chân dung khách (lễ tân nhìn khi khách quét vân tay). Một ảnh mỗi
   người, đã thu nhỏ ~480px ở máy (~30KB). Tách bảng riêng để tìm / liệt kê
   hội viên không phải kéo theo ảnh. source: pigym | app. */
CREATE TABLE IF NOT EXISTS member_photos (
  member_id   INTEGER PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
  photo       TEXT    NOT NULL,
  source      TEXT    NOT NULL DEFAULT 'app',
  employee_id INTEGER,
  created_at  INTEGER NOT NULL
);

/* Ảnh cũ: mỗi lần xoá hoặc chụp đè, ảnh trước đó vào đây — lỡ tay thì quản
   lý bấm "Lấy lại ảnh cũ". Giữ 90 ngày. */
CREATE TABLE IF NOT EXISTS member_photos_old (
  id          INTEGER PRIMARY KEY,
  member_id   INTEGER NOT NULL,
  photo       TEXT    NOT NULL,
  source      TEXT    NOT NULL DEFAULT 'app',
  taken_at    INTEGER NOT NULL DEFAULT 0,
  why         TEXT    NOT NULL DEFAULT 'doi',   -- doi (chụp đè) | xoa
  employee_id INTEGER,
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pho_old ON member_photos_old(member_id, created_at);

/* Thùng mẫu vân tay cũ: mỗi lần mẫu bị lấy lại (đè) hoặc xoá, mẫu cũ chuyển
   vào đây 90 ngày — quản lý khôi phục được. Máy quầy lấy lại thì status ''
   (chờ quản lý xem ở màn "Vân tay lấy lại"); quản lý tự làm thì 'ok' luôn.
   why: lay_lai | xoa | khoi_phuc (mẫu bị thay bởi lần khôi phục). */
CREATE TABLE IF NOT EXISTS member_fps_old (
  id          INTEGER PRIMARY KEY,
  member_id   INTEGER NOT NULL,
  finger      INTEGER NOT NULL DEFAULT 0,
  fir         TEXT    NOT NULL,
  source      TEXT    NOT NULL DEFAULT 'app',
  taken_by    INTEGER,                         -- ai lấy mẫu cũ này
  taken_at    INTEGER NOT NULL DEFAULT 0,
  why         TEXT    NOT NULL DEFAULT 'lay_lai',
  by_staff    INTEGER NOT NULL DEFAULT 0,      -- 1 = máy quầy làm (tính vào giới hạn mỗi ngày)
  employee_id INTEGER,                         -- ai thay / xoá
  created_at  INTEGER NOT NULL,
  status      TEXT    NOT NULL DEFAULT '',     -- '' chờ xem | ok | restored
  reviewed_by INTEGER,
  reviewed_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_fps_old ON member_fps_old(status, created_at);

/* Mẫu vân tay SecuGen (SecuBSP, dạng chữ "FIR" — chính là cái piGym lưu).
   Mẫu là con số đã mã hoá của SecuGen, không dựng lại được ảnh ngón tay.
   finger: 0 = ngón thứ nhất (mẫu từ piGym), 1 = ngón thứ hai. */
CREATE TABLE IF NOT EXISTS member_fps (
  id          INTEGER PRIMARY KEY,
  member_id   INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  finger      INTEGER NOT NULL DEFAULT 0,
  fir         TEXT    NOT NULL,
  source      TEXT    NOT NULL DEFAULT 'app',       -- pigym | app
  employee_id INTEGER,
  created_at  INTEGER NOT NULL,
  UNIQUE (member_id, finger)
);

/* Lượt khách vào tập — ghi khi khách quét vân tay ở quầy (via 'fp'), hoặc
   lễ tân bấm tay cho vào (via 'tay'). Một khách quét lại trong 30 phút chỉ
   tính một lượt. */
CREATE TABLE IF NOT EXISTS checkins (
  id          INTEGER PRIMARY KEY,
  member_id   INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  day         TEXT    NOT NULL,
  at          INTEGER NOT NULL,
  via         TEXT    NOT NULL DEFAULT 'fp',
  employee_id INTEGER
);
CREATE INDEX IF NOT EXISTS idx_ci_member ON checkins(member_id, at);
CREATE INDEX IF NOT EXISTS idx_ci_day    ON checkins(day);

/* Sổ tay hỏi – đáp cho nhân viên. Mỗi dòng là một "Điều" có SỐ CỐ ĐỊNH (no):
   chủ nhắn "xem điều 4" thì điều 4 mãi là điều 4, xoá điều khác cũng không
   dồn số. active = 0 là bản nháp, nhân viên chưa thấy. */
CREATE TABLE IF NOT EXISTS handbook (
  id          INTEGER PRIMARY KEY,
  no          INTEGER NOT NULL,
  title       TEXT    NOT NULL,
  body        TEXT    NOT NULL DEFAULT '',
  grp         TEXT    NOT NULL DEFAULT '',
  active      INTEGER NOT NULL DEFAULT 1,
  created_by  INTEGER,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_handbook_no ON handbook(no);

/* Nhân viên gửi câu hỏi / góp ý ngay trong sổ tay. Chủ trả lời bằng cách chỉ
   tới một điều (answer_no), viết thành điều mới, hoặc nhắn một câu (reply). */
CREATE TABLE IF NOT EXISTS handbook_asks (
  id          INTEGER PRIMARY KEY,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  text        TEXT    NOT NULL,
  status      TEXT    NOT NULL DEFAULT 'pending',     -- pending | answered
  answer_no   INTEGER,
  reply       TEXT    NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL,
  answered_at INTEGER,
  answered_by INTEGER,
  seen_at     INTEGER NOT NULL DEFAULT 0              -- người hỏi đã xem câu trả lời chưa
);
CREATE INDEX IF NOT EXISTS idx_hb_asks ON handbook_asks(status, created_at);

/* Mục cha của sổ tay. Chữ cái A, B, C… KHÔNG lưu mà suy ra từ thứ tự (pos):
   chủ đổi thứ tự mục thì chữ đổi theo. Điều con (handbook.cat_id, pos) đánh
   số 1, 2, 3… trong mục, chỉ đếm điều đang hiện — nên mã "A3" là thứ chủ đọc
   cho nhân viên. Cột handbook.no giữ làm khoá nội bộ cố định (câu trả lời
   cũ, link cũ "#sotay-4" vẫn tra được). */
CREATE TABLE IF NOT EXISTS handbook_cats (
  id          INTEGER PRIMARY KEY,
  name        TEXT    NOT NULL,
  pos         INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL
);

/* Sổ sửa chữa – bảo hành thiết bị: sửa gì, ngày nào, ai sửa, bảo hành tới
   ngày nào — kèm ảnh hoá đơn / phiếu bảo hành làm bằng chứng. until là ngày
   hết bảo hành (YYYY-MM-DD, '' = không bảo hành). */
CREATE TABLE IF NOT EXISTS repairs (
  id          INTEGER PRIMARY KEY,
  device      TEXT    NOT NULL,
  fix_date    TEXT    NOT NULL,
  vendor      TEXT    NOT NULL DEFAULT '',
  phone       TEXT    NOT NULL DEFAULT '',
  work        TEXT    NOT NULL DEFAULT '',
  cost        INTEGER NOT NULL DEFAULT 0,
  months      INTEGER NOT NULL DEFAULT 0,
  until       TEXT    NOT NULL DEFAULT '',
  note        TEXT    NOT NULL DEFAULT '',
  created_by  INTEGER,
  created_at  INTEGER NOT NULL,
  updated_by  INTEGER,
  updated_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_repairs_until ON repairs(until);
CREATE TABLE IF NOT EXISTS repair_photos (
  id          INTEGER PRIMARY KEY,
  repair_id   INTEGER NOT NULL REFERENCES repairs(id) ON DELETE CASCADE,
  photo       TEXT    NOT NULL,
  employee_id INTEGER,
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_repair_photos ON repair_photos(repair_id);

/* Việc ngoài luồng (vô lược nước hoa, gấp mặt nạ…) để nhân viên tăng thu
   nhập. Mỗi sản phẩm có các MỐC: làm đủ n đơn vị trong ngày thì mỗi giờ công
   hôm đó được cộng thêm k nghìn. tiers = JSON [{"n":30,"k":4},…]; per = số
   đơn vị nhỏ trong một đơn vị (1 bịch = 12 lược) chỉ để hiện cho dễ hiểu. */
CREATE TABLE IF NOT EXISTS side_products (
  id          INTEGER PRIMARY KEY,
  name        TEXT    NOT NULL,
  unit        TEXT    NOT NULL DEFAULT 'bịch',
  sub_unit    TEXT    NOT NULL DEFAULT '',
  per         INTEGER NOT NULL DEFAULT 0,
  tiers       TEXT    NOT NULL DEFAULT '[]',
  active      INTEGER NOT NULL DEFAULT 1,
  pos         INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL
);
/* Một dòng = một người, một ngày, một sản phẩm, đạt mốc nào. Tên sản phẩm,
   mốc và mức k/giờ CHÉP LẠI lúc ghi — sau này đổi bảng mốc thì ngày cũ vẫn
   giữ đúng số đã hứa. Tiền = rate × giờ công ngày đó (tính lúc ra bảng lương). */
CREATE TABLE IF NOT EXISTS side_jobs (
  id          INTEGER PRIMARY KEY,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  work_date   TEXT    NOT NULL,
  product_id  INTEGER NOT NULL,
  product     TEXT    NOT NULL,
  unit        TEXT    NOT NULL DEFAULT '',
  tier_n      INTEGER NOT NULL,
  rate        REAL    NOT NULL,
  done        INTEGER NOT NULL DEFAULT 0,
  created_by  INTEGER,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_side_jobs ON side_jobs(employee_id, work_date, product_id);
CREATE INDEX IF NOT EXISTS idx_side_jobs_date ON side_jobs(work_date);

/* Quầy báo nhầm. Máy quầy không tự xoá được khoản đã thu; trước đây bấm nhầm
   thì lễ tân ghi một khoản "Chi" giả cho két khớp — sổ chi sai theo. Giờ bấm
   "Báo nhầm": dòng đó được nhấc nguyên vẹn ra đây (data = JSON), két tính lại
   ngay, quản lý xem ở màn Hôm nay rồi đồng ý hoặc trả về chỗ cũ. */
CREATE TABLE IF NOT EXISTS void_requests (
  id          INTEGER PRIMARY KEY,
  kind        TEXT    NOT NULL,                     -- sale | member | debtpay
  ref_id      INTEGER NOT NULL,                     -- id cũ của dòng
  data        TEXT    NOT NULL,
  what        TEXT    NOT NULL DEFAULT '',
  amount      INTEGER NOT NULL DEFAULT 0,
  method      TEXT    NOT NULL DEFAULT 'cash',
  member_id   INTEGER,
  reason      TEXT    NOT NULL DEFAULT '',
  holder      TEXT    NOT NULL DEFAULT '',          -- ai đang giữ ca lúc báo
  employee_id INTEGER,                              -- tài khoản bấm
  close_id    INTEGER,                              -- ca nào; NULL = ca đang mở
  sold_at     INTEGER NOT NULL,
  created_at  INTEGER NOT NULL,
  status      TEXT    NOT NULL DEFAULT 'pending',   -- pending | ok (đồng ý huỷ) | back (trả về) | undo (quầy tự lấy lại)
  decided_by  INTEGER,
  decided_at  INTEGER
);
CREATE INDEX IF NOT EXISTS idx_void_close  ON void_requests(close_id);
CREATE INDEX IF NOT EXISTS idx_void_status ON void_requests(status);

/* Mã lượt bấm của các lệnh thu tiền / nhập kho. Mạng rớt đúng lúc máy chủ vừa
   lưu xong thì màn hình báo lỗi, người ta bấm lại: cùng mã → trả lại kết quả
   lần trước, không thu lần nữa. Giữ 3 ngày rồi tự dọn. */
CREATE TABLE IF NOT EXISTS request_ids (
  rid        TEXT    PRIMARY KEY,
  sig        TEXT    NOT NULL,
  result     TEXT    NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_request_ids_at ON request_ids(created_at);

/* Nhắc gia hạn: ai đã nhắc khách nào, cho lần hết hạn nào. Khách gia hạn thì
   end_date đổi, lần sau sắp hết lại vào danh sách từ đầu. */
CREATE TABLE IF NOT EXISTS renew_notes (
  id          INTEGER PRIMARY KEY,
  member_id   INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  end_date    TEXT    NOT NULL,
  employee_id INTEGER,
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_renew_member ON renew_notes(member_id, end_date);
CREATE INDEX IF NOT EXISTS idx_renew_at     ON renew_notes(created_at);
