<?php
/* ============================================================
   lib.php — phần dùng chung giữa index.php (app gọi vào) và
   cron.php (máy chủ tự chạy: đóng ca bị bỏ quên, nhắc ca qua Telegram).

   Nguyên tắc xuyên suốt file này: MỌI mốc thời gian đều do server sinh
   bằng time(). Không có chỗ nào nhận giờ từ máy người dùng gửi lên, vì
   đổi giờ hệ thống trên điện thoại là chuyện năm giây.
   ============================================================ */
declare(strict_types=1);
/* Cảnh báo lặt vặt của PHP mà in ra màn hình thì chen vào giữa JSON, app
   đọc không được. Ẩn đi — lỗi thật đã có shGhiLoi / shTraLoi bên dưới. */
@ini_set('display_errors', '0');

/* Báo lỗi rồi dừng. index.php có out() riêng để trả JSON; cron.php
   không có, thì trả chữ thường cho người đọc bằng mắt. */
function shFail(string $msg, int $code = 500) {
  if (function_exists('out')) out(['ok' => false, 'error' => $msg], $code);
  http_response_code($code);
  header('Content-Type: text/plain; charset=utf-8');
  echo $msg;
  exit;
}

/* Lỗi không ai bắt (truy vấn hỏng, hết bộ nhớ…): trước đây PHP trả trang
   lỗi HTML, app chỉ báo được "Máy chủ trả về dữ liệu lạ (500)" — không ai
   biết hỏng ở đâu. Giờ trả JSON kèm câu lỗi + chỗ hỏng để chụp màn hình
   gửi lại, và ghi thêm vào api/data/loi.log (thư mục đã chặn tải). */
function shGhiLoi(string $chu): void {
  $f = defined('SH_DB_FILE') ? dirname(SH_DB_FILE) : __DIR__ . '/data';
  @file_put_contents($f . '/loi.log', date('Y-m-d H:i:s') . ' ' . ($_SERVER['REQUEST_URI'] ?? '') . ' '
    . (isset($GLOBALS['action']) ? '[' . $GLOBALS['action'] . '] ' : '') . $chu . "\n", FILE_APPEND);
}
/* Đọc nhật ký lỗi (api/data/loi.log), mới nhất trước. Mỗi dòng:
   "Y-m-d H:i:s <đường dẫn> [lệnh] <câu lỗi>". */
function shLoiFile(): string {
  return (defined('SH_DB_FILE') ? dirname(SH_DB_FILE) : __DIR__ . '/data') . '/loi.log';
}
function shLoiDoc(int $toiDa = 300): array {
  $f = shLoiFile();
  if (!is_file($f)) return [];
  $ds = array_slice(@file($f, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) ?: [], -$toiDa);
  $ra = [];
  foreach (array_reverse($ds) as $l) {
    if (!preg_match('/^(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d) (\S*) (?:\[([a-z_0-9]+)\] )?(.*)$/u', $l, $m)) continue;
    $ra[] = ['at' => (int)strtotime($m[1]), 'action' => $m[3], 'msg' => $m[4]];
  }
  return $ra;
}
/* Số lỗi mới kể từ lần người này mở màn Lỗi máy chủ. */
function shLoiMoi(int $uid): int {
  $moc = (int)shSetting('loi_seen_' . $uid, '0');
  $n = 0;
  foreach (shLoiDoc(200) as $l) if ($l['at'] > $moc) $n++;
  return $n;
}

function shTraLoi(string $chu): void {
  if (!headers_sent()) {
    http_response_code(500);
    header('Content-Type: application/json; charset=utf-8');
  }
  echo json_encode(['ok' => false, 'code' => 'server_error', 'error' => 'Máy chủ gặp lỗi: ' . $chu], JSON_UNESCAPED_UNICODE);
}
set_exception_handler(function (Throwable $e) {
  $chu = $e->getMessage() . ' (' . basename($e->getFile()) . ':' . $e->getLine() . ')';
  shGhiLoi(get_class($e) . ': ' . $chu);
  shTraLoi($chu);
});
register_shutdown_function(function () {
  $l = error_get_last();
  if (!$l || !in_array($l['type'], [E_ERROR, E_PARSE, E_CORE_ERROR, E_COMPILE_ERROR], true)) return;
  $chu = $l['message'] . ' (' . basename($l['file']) . ':' . $l['line'] . ')';
  shGhiLoi('FATAL: ' . $chu);
  if (!headers_sent()) { while (ob_get_level()) ob_end_clean(); shTraLoi($chu); }
});

/* ---------------- cấu hình ---------------- */

if (!is_file(__DIR__ . '/config.php'))
  shFail('Chưa có api/config.php — chép config.example.php thành config.php rồi dán mã PIN chủ vào.', 503);
require __DIR__ . '/config.php';

if (!defined('SH_OWNER_PHONE') || SH_OWNER_PHONE === '')
  shFail('Chưa đặt SH_OWNER_PHONE trong api/config.php.', 503);
if (!defined('SH_OWNER_PIN') || SH_OWNER_PIN === '' || str_contains(SH_OWNER_PIN, 'DAN_MA_VAO_DAY'))
  shFail('Chưa đặt PIN chủ trong api/config.php. Chạy "node tools/hash-pin.js" để tạo mã rồi dán vào.', 503);

/* Hosting thường chạy giờ UTC. Lệch 7 tiếng thì ca đêm sẽ bị tính sang
   ngày hôm sau và báo cáo tháng sai bét, nên chốt múi giờ ngay từ đây. */
if (!defined('SH_TZ')) define('SH_TZ', 'Asia/Ho_Chi_Minh');
date_default_timezone_set(SH_TZ);

/* Cửa sổ đổi mã, tính bằng giây. 30 đủ ngắn để chụp màn hình gửi cho nhau
   là hết hạn, đủ dài để người lớn tuổi gõ kịp 6 số. */
if (!defined('SH_CODE_PERIOD')) define('SH_CODE_PERIOD', 30);

/* Ca mở quá số giờ này mà chưa chấm ra thì coi như quên, cron tự đóng
   và gắn cờ cho quản lý xử lý — thay vì để treo mãi làm hỏng báo cáo. */
if (!defined('SH_MAX_SHIFT_HOURS')) define('SH_MAX_SHIFT_HOURS', 14);
if (!defined('SH_PHIEN_NGAY')) define('SH_PHIEN_NGAY', 90);        // máy không mở app chừng này ngày → đăng nhập lại

$DB_FILE = defined('SH_DB_FILE') ? SH_DB_FILE : __DIR__ . '/data/shifthub.sqlite';

/* ---------------- kết nối ---------------- */

/* Hai lớp nhỏ này để nhiều máy cùng dùng một lúc không bị "database is
   locked". SQLite có chịu ĐỢI máy kia ghi xong (busy_timeout 5 giây), nhưng
   chỉ khi yêu cầu này không đang đọc dở — đang đọc dở mà xin ghi thì nó báo
   lỗi ngay, vì sợ hai bên đợi nhau mãi.

   1. Lấy MỘT dòng (fetch / fetchColumn) xong là đóng câu đọc luôn. Cả code
      chỉ dùng fetchAll() hoặc lấy đúng một dòng; muốn lặp từng dòng thì
      dùng fetchAll(), đừng gọi fetch() nhiều lần.
   2. Giao dịch nào cũng xin khoá ghi ngay từ đầu (BEGIN IMMEDIATE), không
      đợi tới câu ghi đầu tiên ở giữa chừng.
   3. Lệnh nào ĐỌC để quyết định rồi mới GHI (gói này chốt ca chưa, khách còn
      nợ không…) thì beginTransaction() TRƯỚC câu đọc, commit() trước khi trả
      lời. Vì (1) đóng câu đọc rồi nên không còn lỗi khoá nào chặn hộ: máy kia
      chen vào giữa lúc đọc và lúc ghi là ghi theo số cũ mà không ai hay (quầy
      đổi cách trả tiền đúng lúc chốt két thì biên bản lệch với sổ). */
class ShCau extends PDOStatement {
  protected function __construct() {}
  #[\ReturnTypeWillChange]
  public function fetch($mode = 0, $ori = PDO::FETCH_ORI_NEXT, $off = 0) {
    $r = parent::fetch($mode, $ori, $off);
    $this->closeCursor();
    return $r;
  }
  #[\ReturnTypeWillChange]
  public function fetchColumn($col = 0) {
    $r = parent::fetchColumn($col);
    $this->closeCursor();
    return $r;
  }
}
class ShKho extends PDO {
  private static $mo = null;                     // kho đang có giao dịch mở
  public function beginTransaction(): bool { $this->exec('BEGIN IMMEDIATE'); self::$mo = $this; return true; }
  public function commit(): bool   { $this->exec('COMMIT');   self::$mo = null; return true; }
  public function rollBack(): bool { self::$mo = null; $this->exec('ROLLBACK'); return true; }
  /* out() báo lỗi giữa chừng thì gọi: huỷ phần đang ghi dở, để việc chạy sau
     khi trả lời (sao lưu) không dính vào giao dịch còn treo. */
  public static function boDo(): void {
    if (!self::$mo) return;
    try { self::$mo->rollBack(); } catch (Throwable $e) { self::$mo = null; }
  }
}

function db(): PDO {
  static $pdo = null;
  if ($pdo) return $pdo;
  global $DB_FILE;

  if (!in_array('sqlite', PDO::getAvailableDrivers(), true))
    shFail('Hosting này không bật pdo_sqlite. Xem phần "Nếu hosting không có SQLite" trong README.', 503);

  $dir = dirname($DB_FILE);
  if (!is_dir($dir)) @mkdir($dir, 0700, true);
  /* Chặn tải file cơ sở dữ liệu qua trình duyệt, phòng khi thư mục này
     lỡ nằm trong public_html. Trong đó có giờ công và ảnh của nhân viên. */
  if (is_dir($dir) && !is_file($dir . '/.htaccess'))
    @file_put_contents($dir . '/.htaccess', "Require all denied\nOrder allow,deny\nDeny from all\n");

  try {
    $pdo = new ShKho('sqlite:' . $DB_FILE, null, null, [
      PDO::ATTR_ERRMODE            => PDO::ERRMODE_EXCEPTION,
      PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
      PDO::ATTR_STATEMENT_CLASS    => ['ShCau', []],
    ]);
  } catch (Throwable $e) {
    shFail('Không mở được cơ sở dữ liệu: ' . $e->getMessage(), 503);
  }

  $pdo->exec('PRAGMA foreign_keys = ON');
  $pdo->exec('PRAGMA busy_timeout = 5000');
  shMigrate($pdo);
  return $pdo;
}

/* Tạo bảng nếu chưa có. Chạy mỗi lần gọi API nhưng schema.sql toàn
   "IF NOT EXISTS" nên lần thứ hai trở đi gần như không tốn gì. */
function shMigrate(PDO $pdo): void {
  $sql = @file_get_contents(__DIR__ . '/schema.sql');
  if ($sql === false) shFail('Thiếu file api/schema.sql.', 500);

  /* Bảng availability đổi khoá duy nhất (thêm bộ phận vào). SQLite không
     sửa được ràng buộc UNIQUE tại chỗ — phải dựng bảng mới rồi chuyển dữ
     liệu. Đổi tên bảng cũ TRƯỚC khi chạy schema.sql, để chính schema.sql
     dựng bảng mới, khỏi phải chép lại câu CREATE ở hai chỗ rồi có ngày
     sửa một chỗ quên chỗ kia. */
  $canChuyen = false;
  $co = $pdo->query("SELECT name FROM sqlite_master WHERE type='table' AND name='availability'")
            ->fetchColumn();
  if ($co) {
    $coCot = false;
    foreach ($pdo->query('PRAGMA table_info(availability)')->fetchAll() as $c)
      if ($c['name'] === 'department_id') $coCot = true;
    if (!$coCot) {
      $pdo->exec('DROP TABLE IF EXISTS availability_cu');
      $pdo->exec('ALTER TABLE availability RENAME TO availability_cu');
      $canChuyen = true;
    }
  }

  $pdo->exec($sql);

  if ($canChuyen) {
    /* Đăng ký cũ chưa nói bộ phận nào, nên chuyển thành 0 = bên nào cũng
       được. Đó đúng là ý nghĩa nó vẫn mang từ trước tới giờ. */
    $pdo->exec('INSERT INTO availability
                  (id, employee_id, work_date, shift_id, department_id, note, created_at)
                SELECT id, employee_id, work_date, shift_id, 0, note, created_at
                  FROM availability_cu');
    $pdo->exec('DROP TABLE availability_cu');
  }

  /* "CREATE TABLE IF NOT EXISTS" chỉ dựng bảng còn thiếu, nó không đụng tới
     bảng đã có. Nên cột thêm về sau phải tự vá vào đây, không thì máy đang
     chạy nâng cấp xong là hỏng — bảng cũ thiếu cột mới. */
  shAddColumn($pdo, 'employees', 'rate', 'REAL NOT NULL DEFAULT 0');
  shAddColumn($pdo, 'payroll_items', 'note', "TEXT NOT NULL DEFAULT ''");
  /* 0 = dòng tính trên TỔNG giờ cả tháng, không thuộc bộ phận nào. Đúng
     bằng cách các bảng lương cũ vẫn tính, nên bảng cũ không đổi số. */
  shAddColumn($pdo, 'payroll_items', 'department_id', 'INTEGER NOT NULL DEFAULT 0');

  /* Gym, đợt 2: dịch vụ cộng thêm, khách lưu ý, giao ca có đếm hàng. */
  shAddColumn($pdo, 'packages',     'kind',        "TEXT NOT NULL DEFAULT 'goi'");
  shAddColumn($pdo, 'packages',     'days_text',   "TEXT NOT NULL DEFAULT ''");
  shAddColumn($pdo, 'memberships',  'kind',        "TEXT NOT NULL DEFAULT 'goi'");
  shAddColumn($pdo, 'memberships',  'hold_from',   "TEXT NOT NULL DEFAULT ''");
  shAddColumn($pdo, 'memberships',  'hold_to',     "TEXT NOT NULL DEFAULT ''");
  shAddColumn($pdo, 'members',      'no_fp',       'INTEGER NOT NULL DEFAULT 0');
  shAddColumn($pdo, 'members',      'hold_from',   "TEXT NOT NULL DEFAULT ''");
  shAddColumn($pdo, 'members',      'hold_to',     "TEXT NOT NULL DEFAULT ''");
  shAddColumn($pdo, 'products',     'sell',        'INTEGER NOT NULL DEFAULT 1');
  shAddColumn($pdo, 'products',     'count_shift', 'INTEGER NOT NULL DEFAULT 1');
  shAddColumn($pdo, 'shift_closes', 'open_adjust', 'INTEGER NOT NULL DEFAULT 0');
  /* Đợt 3: mục lớn cho gói tập. */
  shAddColumn($pdo, 'packages',     'grp',         "TEXT NOT NULL DEFAULT ''");
  shAddColumn($pdo, 'shift_closes', 'float_cash',  'INTEGER NOT NULL DEFAULT 0');
  shAddColumn($pdo, 'shift_closes', 'mid',         'INTEGER NOT NULL DEFAULT 0');
  shAddColumn($pdo, 'shift_closes', 'rut',         'INTEGER NOT NULL DEFAULT 0');
  /* Đợt 4: công nợ khách quen, thẻ HSSV. */
  shAddColumn($pdo, 'members',      'debt_ok',       'INTEGER NOT NULL DEFAULT 0');
  shAddColumn($pdo, 'members',      'debt_limit',    'INTEGER NOT NULL DEFAULT 0');   // 0 = không giới hạn
  shAddColumn($pdo, 'members',      'student',       "TEXT NOT NULL DEFAULT ''");    // '' | pending | ok | rejected
  shAddColumn($pdo, 'members',      'student_until', "TEXT NOT NULL DEFAULT ''");
  shAddColumn($pdo, 'members',      'student_note',  "TEXT NOT NULL DEFAULT ''");
  shAddColumn($pdo, 'sales',        'member_id',     'INTEGER');
  shAddColumn($pdo, 'members',      'pg_id',         'INTEGER NOT NULL DEFAULT 0');   // mã khách bên piGym, nếu nhập từ đó
  shAddColumn($pdo, 'packages',     'new_only',      'INTEGER NOT NULL DEFAULT 0');   // giá khuyến mãi chỉ cho khách đăng ký lần đầu
  shAddColumn($pdo, 'packages',     'trial',         'INTEGER NOT NULL DEFAULT 0');   // gói tập thử: không tính là "đã đăng ký" khi xét giá khách mới
  /* Chốt ca đối chiếu với piGym (máy vân tay cũ vẫn chạy song song): số lượt
     đăng ký piGym ghi trong ca, số app ghi, và từng gói đã thấy bên piGym chưa.
     -1 = lần chốt trước khi có bước này. */
  shAddColumn($pdo, 'shift_closes', 'pg_count',      'INTEGER NOT NULL DEFAULT -1');
  shAddColumn($pdo, 'shift_closes', 'pg_app',        'INTEGER NOT NULL DEFAULT -1');
  shAddColumn($pdo, 'memberships',  'pg_ok',         'INTEGER NOT NULL DEFAULT 0');
  /* Thâm niên: tiền cộng thêm mỗi giờ công (nghìn đồng, như rate) — mỗi
     người một mức, chủ nâng dần theo thời gian làm. deleted = đã xoá khỏi
     danh sách nhưng còn lịch sử (chấm công, bán hàng…) nên giữ lại dòng. */
  shAddColumn($pdo, 'employees',    'seniority',     'REAL NOT NULL DEFAULT 0');
  shAddColumn($pdo, 'employees',    'deleted',       'INTEGER NOT NULL DEFAULT 0');
  /* Hợp đồng giao khoán (Phụ lục 01): training = đang học quy trình (vẫn
     chấm công, đăng ký ca, nhưng không đứng ca một mình, không tính thù
     lao); start_date = ngày bắt đầu nhận khoán CHÍNH THỨC — mốc tính Level
     thâm niên; train_end = ngày chuyển từ đào tạo sang chính thức (để nhắc
     thưởng hoàn thành đào tạo khi đủ 3 tháng); level_hold = giữ Level
     không vượt quá mức này khi đánh giá chưa đạt (-1 = tự động theo thời gian). */
  shAddColumn($pdo, 'employees',    'training',      'INTEGER NOT NULL DEFAULT 0');
  shAddColumn($pdo, 'employees',    'start_date',    "TEXT NOT NULL DEFAULT ''");
  shAddColumn($pdo, 'employees',    'train_end',     "TEXT NOT NULL DEFAULT ''");
  shAddColumn($pdo, 'employees',    'level_hold',    'INTEGER NOT NULL DEFAULT -1');
  /* Nhân viên quên chấm ra tự báo giờ về thật; quản lý duyệt thì thành giờ ra. */
  shAddColumn($pdo, 'attendance',   'out_claim',     'INTEGER');
  /* Thiết bị đăng nhập: địa chỉ mạng + cách vào (mật khẩu / mã máy quầy) —
     để chủ xem tài khoản nào đang mở trên máy nào, lạ thì đá ra. */
  shAddColumn($pdo, 'sessions',     'ip',            "TEXT NOT NULL DEFAULT ''");
  shAddColumn($pdo, 'sessions',     'via',           "TEXT NOT NULL DEFAULT ''");
  $pdo->exec('CREATE INDEX IF NOT EXISTS idx_mem_pg ON members(pg_id)');
  shAddColumn($pdo, 'member_cards', 'via',           "TEXT NOT NULL DEFAULT 'app'");   // app | zalo
  shAddColumn($pdo, 'shift_closes', 'debt_cash',     'INTEGER NOT NULL DEFAULT 0');
  shAddColumn($pdo, 'shift_closes', 'debt_transfer', 'INTEGER NOT NULL DEFAULT 0');
  shAddColumn($pdo, 'shift_closes', 'debt_sale',     'INTEGER NOT NULL DEFAULT 0');
  /* Sổ thu / chi ngoài bán hàng (bảng expenses): chi = lấy tiền ra, thu =
     tiền ngoài luồng bỏ thêm vào két, dc = chủ chỉnh lại tiền đầu ca (số có
     dấu). Biên bản chốt chụp lại cả hai khoản mới. */
  shAddColumn($pdo, 'expenses',     'kind',          "TEXT NOT NULL DEFAULT 'chi'");
  shAddColumn($pdo, 'shift_closes', 'income_cash',   'INTEGER NOT NULL DEFAULT 0');
  shAddColumn($pdo, 'shift_closes', 'adjust_cash',   'INTEGER NOT NULL DEFAULT 0');
  /* Sổ tay chia mục cha (handbook_cats) — điều con nằm ở mục nào, thứ tự mấy. */
  shAddColumn($pdo, 'handbook',     'cat_id',        'INTEGER NOT NULL DEFAULT 0');
  shAddColumn($pdo, 'handbook',     'pos',           'INTEGER NOT NULL DEFAULT 0');
  /* Hàng lấy không thu tiền (phòng tóc, phòng tập, tặng khách): method =
     'free', total = 0, ai lấy ghi ở đây. */
  shAddColumn($pdo, 'sales',        'free_to',       "TEXT NOT NULL DEFAULT ''");

  /* Số điện thoại lưu từ trước có thể còn ở dạng 84xxxxxxxxx. Từ nay chỗ
     đăng nhập đổi +84 về 0, nên số cũ phải đổi theo — không thì đúng người
     đó gõ số của mình vẫn không tra ra, và máy chỉ báo "không có tài khoản".
     Trùng số thì bỏ qua, thà để nguyên còn hơn làm hỏng một dòng. */
  foreach ($pdo->query('SELECT id, phone FROM employees')->fetchAll() as $e) {
    $moi = shPhone((string)$e['phone']);
    if ($moi === $e['phone'] || $moi === '') continue;
    $st = $pdo->prepare('SELECT id FROM employees WHERE phone = ? AND id <> ?');
    $st->execute([$moi, (int)$e['id']]);
    if ($st->fetch()) continue;
    $pdo->prepare('UPDATE employees SET phone = ? WHERE id = ?')->execute([$moi, (int)$e['id']]);
  }

  shSeedGym($pdo);

  /* Lần đầu chạy: dựng sẵn tài khoản chủ, hai ca và vài bộ phận mẫu,
     để mở app lên là đăng nhập được ngay chứ không gặp màn hình trống. */
  $n = (int)$pdo->query('SELECT COUNT(*) FROM employees')->fetchColumn();
  if ($n === 0) {
    $now = time();
    $pdo->prepare('INSERT INTO employees (name, phone, pin_hash, role, active, created_at)
                   VALUES (?,?,?,?,1,?)')
        ->execute(['Chủ quán', SH_OWNER_PHONE, SH_OWNER_PIN, 'owner', $now]);

    $ins = $pdo->prepare('INSERT OR IGNORE INTO departments (name, color, sort) VALUES (?,?,?)');
    /* Máy mới chỉ dựng một bộ phận. App giờ là của riêng phòng gym — cần
       thêm (lễ tân, PT…) thì thêm ở mục Bộ phận. Có một bộ phận thì mọi
       chỗ hỏi "bên nào?" tự ẩn đi. */
    foreach ([['Gym','#22c55e',1]] as $d)
      $ins->execute($d);

    $ins = $pdo->prepare('INSERT INTO shifts (name, start_time, end_time, sort) VALUES (?,?,?,?)');
    $ins->execute(['Sáng',  '05:00', '11:30', 1]);
    $ins->execute(['Chiều', '14:00', '21:30', 2]);
  }

  shSeedGym3($pdo);
  shChiConGym($pdo);
  shChuTheoCauHinh($pdo);
}

/* Đợt 3, một lần:
   - giờ ca của phòng gym: sáng 5:00–11:30, chiều 14:00–21:30 (chỉ đổi khi
     còn là giờ mẫu cũ 8–14 / 14–22, chủ đã sửa tay thì để yên);
   - chia gói tập vào hai mục "Khách thường" / "Học sinh sinh viên";
   - dựng mục lớn cho hàng hoá từ các nhóm đang có. */
/* Tài khoản chủ đi theo api/config.php. Trước đây số + mật khẩu chủ chỉ
   được đọc ĐÚNG MỘT LẦN lúc dựng tài khoản, nên lỡ chạy lần đầu bằng file
   mẫu (số 0900000000) thì về sau sửa config.php cũng không đăng nhập được.
   Giờ: hễ nội dung SH_OWNER_PHONE / SH_OWNER_PIN trong config.php ĐỔI so
   với lần trước, tài khoản chủ đầu tiên nhận số + mật khẩu mới và mọi
   phiên đăng nhập cũ của chủ bị huỷ. Không đổi thì không đụng gì — chủ tự
   đổi mật khẩu trong app vẫn giữ nguyên. Quên mật khẩu chủ cũng dùng được
   cách này: tạo mã mới, dán vào config.php trên máy chủ. */
function shChuTheoCauHinh(PDO $pdo): void {
  $dau = sha1(SH_OWNER_PHONE . '|' . SH_OWNER_PIN);
  $st = $pdo->query("SELECT value FROM settings WHERE key = 'owner_cfg'");
  if ($st->fetchColumn() === $dau) return;
  $chu = (int)$pdo->query("SELECT id FROM employees WHERE role = 'owner' AND deleted = 0 ORDER BY id LIMIT 1")->fetchColumn();
  if ($chu) {
    $so = shPhone(SH_OWNER_PHONE);
    $st = $pdo->prepare('SELECT id FROM employees WHERE phone = ? AND id <> ?');
    $st->execute([$so, $chu]);
    if ($st->fetch()) return;        /* số đó đang là của người khác — để nguyên, lần sau thử lại */
    $pdo->prepare('UPDATE employees SET phone = ?, pin_hash = ?, active = 1 WHERE id = ?')
        ->execute([$so, SH_OWNER_PIN, $chu]);
    $pdo->prepare('DELETE FROM sessions WHERE employee_id = ?')->execute([$chu]);
  }
  $pdo->prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('owner_cfg', ?)")->execute([$dau]);
}

/* App giờ chỉ dùng cho gym (chủ chốt 28/11/2026): bỏ hai bộ phận mẫu cũ
   "Đóng hàng" và "Barber". Công, lịch, lương đã ghi ở hai bộ phận đó
   chuyển sang Gym để bảng cũ không mất dòng. Chạy một lần. */
function shChiConGym(PDO $pdo): void {
  $st = $pdo->query("SELECT value FROM settings WHERE key = 'seed_chi_gym'");
  if ($st->fetchColumn()) return;
  $gym = (int)$pdo->query("SELECT id FROM departments WHERE name = 'Gym' ORDER BY id LIMIT 1")->fetchColumn();
  if ($gym) {
    $bo = $pdo->query("SELECT id FROM departments WHERE name IN ('Đóng hàng', 'Barber')")->fetchAll(PDO::FETCH_COLUMN);
    foreach ($bo as $id) {
      $id = (int)$id;
      $pdo->exec("UPDATE attendance SET department_id = $gym WHERE department_id = $id");
      $pdo->exec("UPDATE payroll_items SET department_id = $gym WHERE department_id = $id");
      $pdo->exec("UPDATE OR IGNORE assignments SET department_id = $gym WHERE department_id = $id");
      $pdo->exec("DELETE FROM assignments WHERE department_id = $id");
      $pdo->exec("UPDATE OR IGNORE availability SET department_id = $gym WHERE department_id = $id");
      $pdo->exec("DELETE FROM availability WHERE department_id = $id");
      $pdo->exec("INSERT OR IGNORE INTO employee_departments (employee_id, department_id)
                  SELECT employee_id, $gym FROM employee_departments WHERE department_id = $id");
      $pdo->exec("DELETE FROM departments WHERE id = $id");
    }
  }
  $pdo->prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('seed_chi_gym', '1')")->execute();
}

function shSeedGym3(PDO $pdo): void {
  $st = $pdo->query("SELECT value FROM settings WHERE key = 'seed_gym3'");
  if ($st->fetchColumn()) return;
  $pdo->exec("UPDATE shifts SET start_time = '05:00', end_time = '11:30'
               WHERE name = 'Sáng' AND start_time = '08:00' AND end_time = '14:00'");
  $pdo->exec("UPDATE shifts SET end_time = '21:30'
               WHERE name = 'Chiều' AND start_time = '14:00' AND end_time = '22:00'");

  $ins = $pdo->prepare('INSERT OR IGNORE INTO catalog_groups (kind, name, sort) VALUES (?,?,?)');
  $ins->execute(['goi', 'Khách thường', 1]);
  $ins->execute(['goi', 'Học sinh sinh viên', 2]);
  foreach ($pdo->query("SELECT id, name FROM packages WHERE kind = 'goi' AND grp = ''")->fetchAll() as $g) {
    $hs = preg_match('/hssv|sinh vi[eê]n|h[oọ]c sinh/iu', (string)$g['name']);
    $pdo->prepare('UPDATE packages SET grp = ? WHERE id = ?')
        ->execute([$hs ? 'Học sinh sinh viên' : 'Khách thường', (int)$g['id']]);
  }

  $thuTu = ['Nước' => 1, 'Thực phẩm bổ sung' => 2, 'Phụ kiện' => 3, 'Đồ dùng' => 4, 'Khác' => 9];
  $n = 10;
  foreach ($pdo->query('SELECT DISTINCT category FROM products')->fetchAll() as $r)
    $ins->execute(['sp', $r['category'], $thuTu[$r['category']] ?? $n++]);

  $pdo->exec("INSERT OR REPLACE INTO settings (key, value) VALUES ('seed_gym3', '1')");
}

/* Gói tập mẫu, dựng đúng MỘT lần (đánh dấu trong settings). Kiểm "bảng
   rỗng" thì chủ xoá hết gói để làm lại là hôm sau gói mẫu tự mọc lại.
   Gói nào chưa biết giá thì để 0 — màn Gói tập tô cam cho chủ điền. */
function shSeedGym(PDO $pdo): void {
  $st = $pdo->query("SELECT value FROM settings WHERE key = 'seed_gym'");
  if (!$st->fetchColumn()) {
    $ins = $pdo->prepare('INSERT INTO packages (name, days, days_text, price, sort) VALUES (?,?,?,?,?)');
    foreach ([
      ['Vé ngày',          1, '',            0, 1],
      ['1 tháng',          31, '',      320000, 2],
      ['1 tháng · HSSV',   31, '',      265000, 3],
      ['3 tháng',          99, '31+30+31+7',  0, 4],   // 3 tháng thường tặng 1 tuần
      ['3 tháng · HSSV',   93, '31+31+31',    0, 5],
    ] as $g) $ins->execute($g);
    $pdo->exec("INSERT OR REPLACE INTO settings (key, value) VALUES ('seed_gym', '1')");
  }

  /* Đợt 2: ba dịch vụ cộng thêm. Và gói "3 tháng" dựng ở đợt 1 là 93 ngày —
     quán tặng thêm một tuần, nên thành 31+30+31+7. Chỉ sửa khi chủ chưa
     đụng tới (vẫn 93 ngày, chưa đặt giá), đã sửa tay thì để yên. */
  $st = $pdo->query("SELECT value FROM settings WHERE key = 'seed_gym2'");
  if (!$st->fetchColumn()) {
    $ins = $pdo->prepare('INSERT INTO packages (name, kind, days, price, sort) VALUES (?,?,?,?,?)');
    $ins->execute(['Bảo lưu',        'baoluu',   30, 0, 101]);
    $ins->execute(['Cộng dồn',       'congngay',  0, 0, 102]);
    $ins->execute(['Tặng buổi tập',  'congngay',  7, 0, 103]);
    $pdo->exec("UPDATE packages SET days = 99, days_text = '31+30+31+7'
                 WHERE name = '3 tháng' AND days = 93 AND price = 0 AND days_text = ''");
    $pdo->exec("INSERT OR REPLACE INTO settings (key, value) VALUES ('seed_gym2', '1')");
  }
}

/* Thêm một cột nếu bảng chưa có. SQLite không có "ADD COLUMN IF NOT EXISTS"
   nên phải tự hỏi bảng xem đã có chưa. */
function shAddColumn(PDO $pdo, string $bang, string $cot, string $kieu): void {
  $st = $pdo->query("PRAGMA table_info($bang)");
  foreach ($st->fetchAll() as $c) if ($c['name'] === $cot) return;
  $pdo->exec("ALTER TABLE $bang ADD COLUMN $cot $kieu");
}

/* ---------------- mật khẩu ---------------- */

/* Mật khẩu tối thiểu bao nhiêu ký tự. Sáu là mức thấp nhất còn chấp nhận
   được cho app nội bộ có chặn dò; đừng hạ thêm. */
if (!defined('SH_MIN_PASSWORD')) define('SH_MIN_PASSWORD', 6);

/* Cùng định dạng với tools/hash-pin.js bên Node, để tạo mã bằng Node mà
   PHP kiểm được: pbkdf2_sha256$vòng$muối$băm — đúng lối đã dùng ở kol-hub. */
function shVerifyPin(string $pin, string $stored): bool {
  $parts = explode('$', $stored);
  if (count($parts) !== 4 || $parts[0] !== 'pbkdf2_sha256') return false;
  [, $iter, $salt, $hash] = $parts;
  $calc = hash_pbkdf2('sha256', $pin, base64_decode($salt), (int)$iter, 32, true);
  return hash_equals(base64_decode($hash), $calc);
}

function shMakePin(string $pin): string {
  $iter = 210000;
  $salt = random_bytes(16);
  $hash = hash_pbkdf2('sha256', $pin, $salt, $iter, 32, true);
  return 'pbkdf2_sha256$' . $iter . '$' . base64_encode($salt) . '$' . base64_encode($hash);
}

/* Cắt khoảng trắng hai đầu mật khẩu, ở CẢ chỗ đặt lẫn chỗ đăng nhập.

   Bàn phím điện thoại tự chèn một dấu cách sau khi nhận gợi ý từ, và dấu
   cách đó không nhìn thấy được. Quản lý đặt "matkhau123 ", nhân viên gõ
   "matkhau123", máy chủ chỉ biết trả lời "sai mật khẩu" — không ai đoán ra
   lỗi nằm ở đâu. Chỉ cắt hai đầu, bên trong giữ nguyên. */
function shPass(string $s): string { return trim($s); }

/* Chuẩn hoá số điện thoại. Cũng phải dùng ở cả hai đầu: lưu một kiểu mà gõ
   một kiểu thì tra không ra người, và câu báo lỗi lại đổ cho mật khẩu. */
function shPhone(string $s): string {
  $s = preg_replace('/\D/', '', $s);
  /* +84 912… và 0912… là cùng một số. Chỉ đổi khi đủ dài, để số nội bộ
     kiểu "84" hay "8412" không bị hiểu nhầm là mã nước. */
  if (strncmp($s, '84', 2) === 0 && strlen($s) >= 10) $s = '0' . substr($s, 2);
  return $s;
}

/* ---------------- mã chấm công 6 số ---------------- */

/* Bí mật dùng để sinh mã. Sinh ngẫu nhiên lần đầu rồi cất trong CSDL,
   nên không phải cấu hình gì thêm khi cài. Đổi mã này = mọi màn hình
   quầy đang mở phải tải lại. */
function shDeviceSecret(): string {
  $s = shSetting('device_secret', '');
  if ($s === '') {
    $s = bin2hex(random_bytes(32));
    shSetSetting('device_secret', $s);
  }
  return $s;
}

/* Cửa sổ thời gian hiện tại — mã đổi mỗi khi số này tăng. */
function shWindow(?int $at = null): int {
  return intdiv($at ?? time(), SH_CODE_PERIOD);
}

/* Sinh mã 6 số cho một cửa sổ, theo đúng cách TOTP rút số từ HMAC.
   Cùng một cửa sổ thì màn hình quầy và server luôn ra cùng một mã, nên
   không cần lưu mã nào vào đâu cả. */
function shCode(int $window): string {
  $h   = hash_hmac('sha256', (string)$window, shDeviceSecret(), true);
  $off = ord($h[strlen($h) - 1]) & 0x0f;
  $num = ((ord($h[$off])     & 0x7f) << 24)
       | ((ord($h[$off + 1]) & 0xff) << 16)
       | ((ord($h[$off + 2]) & 0xff) << 8)
       |  (ord($h[$off + 3]) & 0xff);
  return str_pad((string)($num % 1000000), 6, '0', STR_PAD_LEFT);
}

/* Kiểm mã nhân viên vừa nhập. Chấp nhận cửa sổ trước và cửa sổ sau để bù
   đồng hồ máy quầy chạy lệch vài giây — nếu chỉ nhận đúng cửa sổ hiện tại
   thì người gõ vào đúng lúc mã đang đổi sẽ bị báo sai một cách vô lý.

   Trả về số cửa sổ đã khớp (để bên gọi ghi lại, chặn dùng lại mã đó),
   hoặc null nếu sai. So sánh bằng hash_equals để không lộ thông tin qua
   thời gian so sánh. */
function shVerifyCode(string $input): ?int {
  $input = preg_replace('/\D/', '', $input);
  if (strlen($input) !== 6) return null;

  $now = shWindow();
  foreach ([$now, $now - 1, $now + 1] as $w) {
    if (hash_equals(shCode($w), $input)) return $w;
  }
  return null;
}

/* Mã này đã được người đó dùng chưa? Mã sống 30 giây, đủ để một người
   chấm vào rồi đưa điện thoại cho người bên cạnh chấm tiếp — nên một mã
   chỉ cho dùng một lần cho mỗi người. */
function shCodeUsed(int $employeeId, int $window): bool {
  $st = db()->prepare('SELECT 1 FROM attendance
                        WHERE employee_id = ?
                          AND (in_code_window = ? OR out_code_window = ?)
                        LIMIT 1');
  $st->execute([$employeeId, $window, $window]);
  return (bool)$st->fetchColumn();
}

/* ---------------- vị trí ---------------- */

/* Khoảng cách giữa hai toạ độ, tính bằng mét (công thức haversine).
   Dùng để biết nhân viên đứng cách quán bao xa lúc bấm nút. */
function shDistance(float $lat1, float $lng1, float $lat2, float $lng2): int {
  $R = 6371000.0;
  $dLat = deg2rad($lat2 - $lat1);
  $dLng = deg2rad($lng2 - $lng1);
  $a = sin($dLat / 2) ** 2
     + cos(deg2rad($lat1)) * cos(deg2rad($lat2)) * sin($dLng / 2) ** 2;
  return (int)round($R * 2 * atan2(sqrt($a), sqrt(1 - $a)));
}

/* ---------------- cấu hình trong CSDL ---------------- */

function shSetting(string $key, ?string $default = null): ?string {
  $st = db()->prepare('SELECT value FROM settings WHERE key = ?');
  $st->execute([$key]);
  $v = $st->fetchColumn();
  return $v === false ? $default : (string)$v;
}

function shSetSetting(string $key, string $value): void {
  db()->prepare('INSERT INTO settings (key, value) VALUES (?,?)
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      ->execute([$key, $value]);
}

/* ---------------- phiên đăng nhập ---------------- */

function shClientIp(): string {
  return (string)($_SERVER['REMOTE_ADDR'] ?? '');
}

/* Token gửi cho máy người dùng là bản gốc, thứ lưu lại là bản băm —
   lộ file CSDL cũng không mạo danh ai được. */
function shNewSession(int $employeeId, string $via = 'pass'): string {
  $token = bin2hex(random_bytes(32));
  $now   = time();
  db()->prepare('INSERT INTO sessions (token_hash, employee_id, created_at, last_seen, user_agent, ip, via)
                 VALUES (?,?,?,?,?,?,?)')
      ->execute([
        hash('sha256', $token), $employeeId, $now, $now,
        substr((string)($_SERVER['HTTP_USER_AGENT'] ?? ''), 0, 200), shClientIp(), $via,
      ]);
  return $token;
}

/* Trả về bản ghi nhân viên đang đăng nhập, hoặc null. Nhân viên đã tắt
   active thì coi như hết phiên luôn — nghỉ việc là mất quyền ngay. */
function shCurrentUser(): ?array {
  $auth = (string)($_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '');
  if (!preg_match('/Bearer\s+([0-9a-f]{64})/i', $auth, $m)) return null;

  $st = db()->prepare('SELECT e.*, s.token_hash, s.last_seen AS phien_luc
                         FROM sessions s
                         JOIN employees e ON e.id = s.employee_id
                        WHERE s.token_hash = ? AND e.active = 1');
  $st->execute([hash('sha256', $m[1])]);
  $row = $st->fetch();
  if (!$row) return null;

  /* Máy bỏ không quá 90 ngày thì phải đăng nhập lại. Trước đây chỉ cron dọn
     phiên cũ — chưa đặt cron thì điện thoại bán đi rồi vẫn vào được app. */
  if (time() - (int)$row['phien_luc'] > SH_PHIEN_NGAY * 86400) {
    db()->prepare('DELETE FROM sessions WHERE token_hash = ?')->execute([$row['token_hash']]);
    return null;
  }

  /* Ghi "dùng lần cuối" mỗi phút một lần thôi. Trước đây lượt gọi nào cũng
     ghi, kể cả lượt chỉ xem — mọi máy giành nhau khoá ghi cả ngày. */
  if (time() - (int)$row['phien_luc'] >= 60)
    db()->prepare('UPDATE sessions SET last_seen = ? WHERE token_hash = ?')
        ->execute([time(), $row['token_hash']]);
  return $row;
}

function shRequireUser(): array {
  $u = shCurrentUser();
  if (!$u) {
    /* Gắn mã riêng cho trường hợp "hết phiên". Giao diện chỉ được tự đăng
       xuất khi thấy mã này — 401 còn dùng cho "sai mật khẩu" nữa, mà gõ
       nhầm mật khẩu một lần rồi bị văng ra ngoài thì quá vô lý. */
    if (function_exists('out'))
      out(['ok' => false, 'code' => 'session_expired',
           'error' => 'Phiên đăng nhập đã hết. Vui lòng đăng nhập lại.'], 401);
    shFail('Phiên đăng nhập đã hết. Vui lòng đăng nhập lại.', 401);
  }
  return $u;
}

function shRequireManager(): array {
  $u = shRequireUser();
  if (!in_array($u['role'], ['manager', 'owner'], true))
    shFail('Mục này chỉ quản lý mới xem được.', 403);
  return $u;
}

/* ---------------- chặn dò PIN ---------------- */

/* Xin một lượt thử mật khẩu. Trả 0 là được thử, và ĐÃ ghi sẵn một lần sai: đúng mật khẩu thì
   gọi shClearLoginFails() để xoá, sai thì thôi, khỏi ghi nữa. Đang bị khoá thì trả số giây
   phải chờ.

   Ghi trước chứ không đợi dò xong: dò mật khẩu cố ý chậm, nên cả chùm yêu cầu bắn cùng lúc
   đều kịp thấy "chưa sai lần nào" và đều được dò (đo 23/12/2026: bắn 60 lần thì dò thật 21,
   trong khi trần là 5). Dò thì làm sau khi đã nhả sổ, không thì cả app đứng đợi. */
function shXinThu(string $phone): int {
  db()->beginTransaction();
  $left = shLockLeft($phone);
  if ($left === 0) shNoteLoginFail($phone);
  db()->commit();
  return $left;
}

/* Còn bị khoá thì trả về số giây phải chờ, không thì 0. */
function shLockLeft(string $phone): int {
  $st = db()->prepare('SELECT locked_until FROM login_attempts WHERE phone = ? AND ip = ?');
  $st->execute([$phone, shClientIp()]);
  $until = (int)$st->fetchColumn();
  return max(0, $until - time());
}

function shNoteLoginFail(string $phone): void {
  $now = time();
  $ip  = shClientIp();
  db()->prepare('INSERT INTO login_attempts (phone, ip, failed, last_try) VALUES (?,?,1,?)
                 ON CONFLICT(phone, ip) DO UPDATE SET
                   failed   = failed + 1,
                   last_try = excluded.last_try')
      ->execute([$phone, $ip, $now]);

  /* Sai 5 lần thì nghỉ 5 phút. Với PIN 6 số, cách này kéo thời gian dò
     hết một triệu tổ hợp từ vài phút lên vài năm. */
  $st = db()->prepare('SELECT failed FROM login_attempts WHERE phone = ? AND ip = ?');
  $st->execute([$phone, $ip]);
  if ((int)$st->fetchColumn() >= 5) {
    db()->prepare('UPDATE login_attempts SET locked_until = ?, failed = 0
                    WHERE phone = ? AND ip = ?')
        ->execute([$now + 300, $phone, $ip]);
  }
}

function shClearLoginFails(string $phone): void {
  db()->prepare('DELETE FROM login_attempts WHERE phone = ? AND ip = ?')
      ->execute([$phone, shClientIp()]);
}

/* ---------------- bộ phận & hệ số ---------------- */

/* Những bộ phận một người làm được. Chưa gán bộ phận nào thì làm được hết —
   quán nhỏ, người ít, ai cũng đỡ được việc của nhau. */
function shDeptsOf(int $eid): array {
  $st = db()->prepare('SELECT d.id, d.name, d.color, d.sort
                         FROM employee_departments ed
                         JOIN departments d ON d.id = ed.department_id
                        WHERE ed.employee_id = ?
                        ORDER BY d.sort, d.name');
  $st->execute([$eid]);
  $rows = $st->fetchAll();
  if (!$rows) $rows = db()->query('SELECT id, name, color, sort FROM departments
                                    ORDER BY sort, name')->fetchAll();
  foreach ($rows as &$r) { $r['id'] = (int)$r['id']; $r['sort'] = (int)$r['sort']; }
  unset($r);
  return $rows;
}

/* Có được phép chấm công / xếp ca cho bộ phận này không. */
function shCoBoPhan(int $eid, int $deptId): bool {
  if ($deptId <= 0) return true;
  foreach (shDeptsOf($eid) as $d) if ($d['id'] === $deptId) return true;
  return false;
}

/* Hệ số của một người ở một bộ phận.

   Có dòng riêng cho bộ phận đó thì lấy, không thì lấy hệ số chung của
   người đó. Người chỉ làm một bên không phải khai gì thêm; người làm hai
   bên với hai giá thì khai thêm đúng chỗ khác giá. */
/* Bộ phận DUY NHẤT của một người; 0 nếu họ làm nhiều bên hoặc chưa gán bên
   nào. Người làm một bên thì không ai hỏi họ trực bên nào — máy tự điền. */
function shBpDuyNhat(int $eid): int {
  $st = db()->prepare('SELECT department_id FROM employee_departments WHERE employee_id = ?');
  $st->execute([$eid]);
  $ds = $st->fetchAll(PDO::FETCH_COLUMN);
  return count($ds) === 1 ? (int)$ds[0] : 0;
}

function shRate(int $eid, int $deptId = 0): float {
  if ($deptId > 0) {
    $st = db()->prepare('SELECT rate FROM employee_rates
                          WHERE employee_id = ? AND department_id = ?');
    $st->execute([$eid, $deptId]);
    $r = $st->fetchColumn();
    if ($r !== false) return (float)$r;
  }
  $st = db()->prepare('SELECT rate FROM employees WHERE id = ?');
  $st->execute([$eid]);
  return (float)$st->fetchColumn();
}

/* ---------------- Level · thâm niên · chuyên cần ----------------

   Theo Phụ lục 01 hợp đồng giao khoán lễ tân. Mức tiền tính theo NGHÌN
   ĐỒNG như hệ số lương (2 = 2.000đ/giờ, 150 = 150.000đ). Chỉnh được ở màn
   Bảng lương; mặc định đúng như hợp đồng v2. */
function shBacLuong(): array {
  $mac = [['m' => 0, 'tn' => 0, 'cc' => 100], ['m' => 1, 'tn' => 2, 'cc' => 100],
          ['m' => 3, 'tn' => 4, 'cc' => 150], ['m' => 7, 'tn' => 6, 'cc' => 200]];
  $j = json_decode(shSetting('luong_level', ''), true);
  if (!is_array($j) || !$j) return $mac;
  $ra = [];
  foreach ($j as $r) if (is_array($r))
    $ra[] = ['m' => max(0, (int)($r['m'] ?? 0)), 'tn' => max(0.0, (float)($r['tn'] ?? 0)), 'cc' => max(0.0, (float)($r['cc'] ?? 0))];
  usort($ra, function ($a, $b) { return $a['m'] <=> $b['m']; });
  return $ra ?: $mac;
}

/* Điều kiện chuyên cần: tối thiểu số buổi / tháng, đi trễ tối đa mấy lần,
   mỗi lần tối đa mấy phút. */
function shDieuKienCC(): array {
  return ['buoi' => (int)shSetting('cc_min_buoi', '14'),
          'tre'  => (int)shSetting('cc_max_tre', '3'),
          'phut' => (int)shSetting('cc_max_phut', '10'),
          /* Bấm chấm công trễ tới chừng này phút thì CHƯA tính là đi trễ: mở
             cửa, bật máy rồi mới bấm được, nên 05:02 không phải là trễ. */
          'du'   => (int)shSetting('cc_du_phut', '5')];
}

/* Cộng n tháng, ngày không có thì lùi về cuối tháng (31/1 + 1 tháng = 28/2). */
function shCongThang(string $d, int $n): string {
  [$y, $m, $dd] = array_map('intval', explode('-', $d));
  $m += $n;
  $y += intdiv($m - 1, 12);
  $m = ($m - 1) % 12 + 1;
  $dd = min($dd, (int)date('t', mktime(0, 0, 0, $m, 1, $y)));
  return sprintf('%04d-%02d-%02d', $y, $m, $dd);
}

/* Số tháng tròn từ ngày bắt đầu tới một ngày. 15/10 → 14/11 = 0, 15/11 = 1. */
function shSoThangTron(string $tu, string $toi): int {
  if ($tu === '' || $toi < $tu) return -1;
  [$y1, $m1, $d1] = array_map('intval', explode('-', $tu));
  [$y2, $m2, $d2] = array_map('intval', explode('-', $toi));
  $n = ($y2 - $y1) * 12 + ($m2 - $m1);
  /* Ngày bắt đầu là 31 mà tháng đích chỉ có 30 ngày thì ngày cuối tháng
     coi như đủ tháng. */
  $cuoi = (int)date('t', strtotime(sprintf('%04d-%02d-01', $y2, $m2)));
  if ($d2 < min($d1, $cuoi)) $n--;
  return $n;
}

/* Level của một người vào một ngày: -1 = chưa chính thức (đang đào tạo / chưa
   có ngày bắt đầu). Giữ Level (đánh giá chưa đạt) thì không vượt mức đó. */
function shLevelNgay(array $emp, string $ngay): int {
  $sd = (string)($emp['start_date'] ?? '');
  $m  = shSoThangTron($sd, $ngay);
  if ($m < 0) return -1;
  $lv = 0;
  foreach (shBacLuong() as $i => $b) if ($m >= $b['m']) $lv = $i;
  $giu = (int)($emp['level_hold'] ?? -1);
  return $giu >= 0 ? min($lv, $giu) : $lv;
}

/* Ngày lên Level kế tiếp (theo thời gian), hoặc '' nếu đã cao nhất. */
function shNgayLenLevel(array $emp, string $ngay): string {
  $sd = (string)($emp['start_date'] ?? '');
  if ($sd === '') return '';
  $m = shSoThangTron($sd, $ngay);
  foreach (shBacLuong() as $b) if ($b['m'] > $m) {
    return shCongThang($sd, $b['m']);      // khớp shSoThangTron
  }
  return '';
}

/* Ngày đầu tiên giờ công được TRẢ THÙ LAO. Đang đào tạo: không ngày nào
   ('9999-12-31'); có ngày chính thức: từ ngày đó; chưa khai gì (nhân viên
   cũ): mọi ngày như trước giờ. */
function shTraTuNgay(array $emp): string {
  if ((int)($emp['training'] ?? 0)) return '9999-12-31';
  /* Chỉ cắt giờ trước ngày chính thức với người ĐÃ QUA đào tạo trên app
     (train_end có ngày). Nhân viên cũ được khai ngày chính thức về sau thì
     mọi giờ đã làm vẫn tính — không thì bảng lương các tháng cũ tụt về 0. */
  return ($emp['train_end'] ?? '') !== '' ? (string)($emp['start_date'] ?? '') : '';
}

/* Công của một tháng để xét thâm niên + chuyên cần. Chỉ tính từ ngày chính
   thức. Mỗi lần chấm công được gán vào một ca:
   - ưu tiên ca người đó ĐƯỢC XẾP hôm ấy (nếu giờ vào nằm trong khoảng ca);
   - không thì ca có giờ bắt đầu gần giờ vào nhất.
   Buổi: phải làm từ NỬA CA trở lên mới tính một buổi (vào trực hộ 2 tiếng
   không thành một buổi chuyên cần).
   Trễ: phút vào so với giờ bắt đầu ca, quá số phút "dư" mới tính. Người
   KHÔNG được xếp ca đó mà vào muộn hơn 1 tiếng là trực thay giữa ca, không
   phải đi trễ.
   Vắng: ca đã xếp (ngày đã qua) mà không có lần chấm công nào. */
function shCongXet(array $emp, string $month): array {
  $eid = (int)$emp['id'];
  $tu  = max($month . '-01', (string)($emp['start_date'] ?? ''));
  $den = date('Y-m-t', strtotime($month . '-01'));
  $kq  = ['buoi' => 0, 'tre' => [], 'vang' => [], 'gio_lv' => []];
  if ((string)($emp['start_date'] ?? '') === '' || (int)($emp['training'] ?? 0) || $tu > $den) return $kq;
  $dk = shDieuKienCC();

  $ca = [];
  foreach (db()->query('SELECT id, name, start_time, end_time FROM shifts WHERE active = 1 ORDER BY sort')->fetchAll() as $c)
    $ca[(int)$c['id']] = $c;
  $st = db()->prepare('SELECT DISTINCT work_date, shift_id FROM assignments
                        WHERE employee_id = ? AND work_date BETWEEN ? AND ? ORDER BY work_date, shift_id');
  $st->execute([$eid, $tu, $den]);
  $xep = [];
  foreach ($st->fetchAll() as $x) $xep[$x['work_date'] . '|' . (int)$x['shift_id']] = true;

  $st = db()->prepare('SELECT work_date, clock_in_at, clock_out_at FROM attendance
                        WHERE employee_id = ? AND work_date BETWEEN ? AND ? AND clock_out_at IS NOT NULL
                        ORDER BY clock_in_at');
  $st->execute([$eid, $tu, $den]);
  $di = [];      /* "ngày|ca" → ['vao' => lần vào sớm nhất, 'giay' => tổng giây, 'bd', 'dai', 'ca'] */
  foreach ($st->fetchAll() as $a) {
    $d = $a['work_date']; $vao = (int)$a['clock_in_at']; $giay = max(0, (int)$a['clock_out_at'] - $vao);
    $chon = null; $lech = PHP_INT_MAX; $daXep = false;
    foreach ($ca as $id => $c) {
      $bd = strtotime("$d {$c['start_time']}"); $kt = strtotime("$d {$c['end_time']}");
      if ($kt <= $bd) $kt += 86400;
      if ($vao >= $kt) continue;                        // ca đó đã hết lúc người này vào
      $coXep = isset($xep["$d|$id"]) && $vao >= $bd - 3 * 3600;
      /* Ca được xếp thắng ca không được xếp; cùng loại thì ca gần giờ vào hơn. */
      if (($coXep && !$daXep) || ($coXep === $daXep && abs($vao - $bd) < $lech)) {
        $chon = ['id' => $id, 'bd' => $bd, 'dai' => $kt - $bd, 'ten' => $c['name']];
        $lech = abs($vao - $bd); $daXep = $coXep;
      }
    }
    $khoa = $d . '|' . ($chon ? $chon['id'] : 'x' . $vao);
    if (!isset($di[$khoa])) $di[$khoa] = ['date' => $d, 'vao' => $vao, 'giay' => 0, 'ca' => $chon];
    $di[$khoa]['giay'] += $giay;
    $lv = shLevelNgay($emp, $d);
    $kq['gio_lv'][$lv] = ($kq['gio_lv'][$lv] ?? 0) + $giay / 3600;
  }

  foreach ($di as $khoa => $b) {
    $c = $b['ca'];
    if ($b['giay'] >= ($c ? $c['dai'] / 2 : 3 * 3600)) $kq['buoi']++;
    if (!$c) continue;
    $phut = intdiv($b['vao'] - $c['bd'], 60);
    if ($phut > $dk['du'] && (isset($xep[$khoa]) || $phut <= 60))
      $kq['tre'][] = ['date' => $b['date'], 'ca' => $c['ten'], 'phut' => $phut];
  }

  $homNay = shToday();
  foreach ($xep as $khoa => $_) {
    [$d, $sid] = explode('|', $khoa);
    if ($d < $homNay && !isset($di[$khoa]))
      $kq['vang'][] = ['date' => $d, 'ca' => isset($ca[(int)$sid]) ? $ca[(int)$sid]['name'] : 'ca'];
  }
  ksort($kq['gio_lv']);
  return $kq;
}

/* Những ca có vấn đề trong tháng của một người — đưa lên đầu bảng lương để
   quản lý sửa TRƯỚC khi trả: ca dài bất thường (quên chấm ra rồi hôm sau mới
   bấm → cả trăm giờ công khống), ca máy tự đóng 0 giờ, ca còn đang mở. */
function shCaCanXem(int $eid, string $month): array {
  $st = db()->prepare("SELECT id, work_date, clock_in_at, clock_out_at, flags FROM attendance
                        WHERE employee_id = ? AND work_date LIKE ?
                          AND (clock_out_at IS NULL OR flags LIKE '%TOO_LONG%' OR flags LIKE '%NO_CLOCK_OUT%' OR flags LIKE '%OUT_LATE%')
                        ORDER BY clock_in_at");
  $st->execute([$eid, $month . '-%']);
  $ra = [];
  foreach ($st->fetchAll() as $a) {
    $mo  = $a['clock_out_at'] === null;
    if ($mo && shDangLam($a)) continue;      /* đang đứng ca thật, có gì đâu mà sửa */
    $gio = $mo ? 0 : round(((int)$a['clock_out_at'] - (int)$a['clock_in_at']) / 3600, 1);
    $ra[] = ['id' => (int)$a['id'], 'date' => $a['work_date'], 'in' => (int)$a['clock_in_at'], 'hours' => $gio,
             'out'  => $mo ? null : date('H:i', (int)$a['clock_out_at']),
             'kind' => $mo ? 'open' : shLoaiCo((string)$a['flags'])];
  }
  return $ra;
}

/* Ca đang mở và còn trong độ dài hợp lý = người ta đang làm, không phải quên chấm ra. */
function shDangLam(array $a): bool {
  return $a['clock_out_at'] === null && time() - (int)$a['clock_in_at'] <= SH_MAX_SHIFT_HOURS * 3600;
}

/* Đang trong ca (của đúng tháng này) thì trả giờ vào — bảng lương gửi lúc này
   sẽ thiếu giờ của ca đó. 0 = không. */
function shVaoCaLuc(int $eid, string $month): int {
  $st = db()->prepare('SELECT clock_in_at, clock_out_at FROM attendance WHERE employee_id = ? AND work_date LIKE ? AND clock_out_at IS NULL ORDER BY clock_in_at DESC LIMIT 1');
  $st->execute([$eid, $month . '-%']);
  $a = $st->fetch();
  return $a && shDangLam($a) ? (int)$a['clock_in_at'] : 0;
}

/* Cờ của một ca cần xem → loại để giao diện chọn câu nhắc. */
function shLoaiCo(string $flags): string {
  if (strpos($flags, 'TOO_LONG') !== false) return 'long';
  return strpos($flags, 'NO_CLOCK_OUT') !== false ? 'auto' : 'late';
}

/* Ca mà một lần chấm vào thuộc về hết lúc nào (ca chưa hết, có giờ bắt đầu
   gần giờ vào nhất). 0 = không dính ca nào. */
function shGioHetCa(int $vao): int {
  $d = shToday($vao); $kq = 0; $lech = PHP_INT_MAX;
  foreach (db()->query('SELECT start_time, end_time FROM shifts WHERE active = 1')->fetchAll() as $c) {
    $bd = strtotime("$d {$c['start_time']}"); $kt = strtotime("$d {$c['end_time']}");
    if ($kt <= $bd) $kt += 86400;
    if ($vao >= $kt || abs($vao - $bd) >= $lech) continue;
    $lech = abs($vao - $bd); $kq = $kt;
  }
  return $kq;
}

/* Một người không thể đứng hai nơi cùng lúc: ca khác của họ đè lên khoảng
   này (chồng quá 1 phút) thì trả ca đó về. $ra = null: ca đang mở, tính tới
   bây giờ. Ca 0 giờ do máy tự đóng thì bỏ qua — nó chưa chiếm giờ nào. */
function shCaTrungGio(int $eid, int $vao, ?int $ra, int $truId = 0): ?array {
  $st = db()->prepare('SELECT id, work_date, clock_in_at, clock_out_at FROM attendance
                        WHERE employee_id = ? AND id <> ? AND (clock_out_at IS NULL OR clock_out_at > clock_in_at)
                          AND clock_in_at < ? AND (clock_out_at IS NULL OR clock_out_at > ?) ORDER BY clock_in_at LIMIT 1');
  /* Đừng viết COALESCE(clock_out_at, ?) > ?: tham số PDO là CHỮ, so với một
     biểu thức thì SQLite coi số luôn nhỏ hơn chữ — điều kiện không bao giờ đúng. */
  $st->execute([$eid, $truId, ($ra ?? time()) - 60, $vao + 60]);
  return $st->fetch() ?: null;
}
function shChuCa(array $a): string {
  return date('H:i', (int)$a['clock_in_at']) . '–' . ($a['clock_out_at'] !== null ? date('H:i', (int)$a['clock_out_at']) : 'chưa ra')
       . ' ngày ' . date('d/m', (int)$a['clock_in_at']);
}

/* Đóng những ca bị bỏ quên (mở quá SH_MAX_SHIFT_HOURS). Trước đây chỉ
   cron.php làm việc này — mà máy chủ chưa đặt cron thì không bao giờ chạy:
   người quên bấm "Ra ca" hôm sau phải bấm Ra ca rồi mới Vào ca được, và ca
   cũ thành 70–90 giờ công khống. Giờ index.php gọi ở mọi lệnh (một câu truy
   vấn nhỏ), cron.php vẫn gọi nếu có.

   Đóng vào đâu? KHÔNG đóng vào lúc này — người đó về từ tối qua, ghi giờ ra
   là sáng nay thì thành 19 tiếng công khống. Đóng đúng bằng giờ vào (0 giờ
   công) rồi gắn cờ để quản lý điền giờ ra thật — thà thiếu rồi sửa, còn hơn
   tự cộng tiền cho người ta mà không ai kiểm. */
function shDongCaQuen(): array {
  $gioMax = defined('SH_MAX_SHIFT_HOURS') ? SH_MAX_SHIFT_HOURS : 14;
  $st = db()->prepare('SELECT a.id, a.clock_in_at, e.name FROM attendance a JOIN employees e ON e.id = a.employee_id
                        WHERE a.clock_out_at IS NULL AND a.clock_in_at < ?');
  $st->execute([time() - $gioMax * 3600]);
  $ra = [];
  foreach ($st->fetchAll() as $r) {
    db()->prepare('UPDATE attendance SET clock_out_at = clock_in_at, out_method = ? WHERE id = ? AND clock_out_at IS NULL')
        ->execute(['auto', (int)$r['id']]);
    shAddFlag((int)$r['id'], 'NO_CLOCK_OUT');
    shAudit(null, 'cron_close_shift', "{$r['name']} vào lúc " . date('d/m H:i', (int)$r['clock_in_at']) . ', quên chấm ra');
    $ra[] = "đóng ca bỏ quên: {$r['name']} (vào " . date('d/m H:i', (int)$r['clock_in_at']) . ')';
  }
  return $ra;
}

/* Số buổi đã đi trong giai đoạn đào tạo (trước ngày chính thức). */
function shBuoiDaoTao(array $emp): int {
  $sd = (string)($emp['start_date'] ?? '');
  if (!(int)($emp['training'] ?? 0) && ($emp['train_end'] ?? '') === '') return 0;
  $sql = 'SELECT COUNT(*) FROM attendance WHERE employee_id = ?';
  $ts  = [(int)$emp['id']];
  if (!(int)($emp['training'] ?? 0) && $sd !== '') { $sql .= ' AND work_date < ?'; $ts[] = $sd; }
  $st = db()->prepare($sql); $st->execute($ts);
  return (int)$st->fetchColumn();
}

/* Nhân viên vừa có ngày chính thức (hoặc vừa đổi): từ tháng này trở đi, dòng
   "Thâm niên" gõ tay đổi thành dòng tự tính, và có dòng Chuyên cần. Tháng cũ
   đã trả thì giữ nguyên. */
function shDungThuongTuDong(int $eid): void {
  $pdo = db(); $thang = date('Y-m');
  $pdo->prepare("UPDATE payroll_items SET source = 'tn', qty = 0, rate = 0, label = 'Thâm niên'
                  WHERE employee_id = ? AND month >= ? AND label LIKE 'Thâm niên%' AND source = 'hours'")
      ->execute([$eid, $thang]);
  $st = $pdo->prepare("SELECT month, SUM(source = 'tn'), SUM(source = 'cc'), MAX(sort) FROM payroll_items
                        WHERE employee_id = ? AND month >= ? GROUP BY month");
  $st->execute([$eid, $thang]);
  $ins = $pdo->prepare('INSERT INTO payroll_items (employee_id, month, label, source, department_id, qty, rate, sort, created_at)
                        VALUES (?,?,?,?,0,?,0,?,?)');
  foreach ($st->fetchAll(PDO::FETCH_NUM) as [$m, $tn, $cc, $sort]) {
    if (!(int)$tn) $ins->execute([$eid, $m, 'Thâm niên', 'tn', 0, (int)$sort + 1, time()]);
    if (!(int)$cc) $ins->execute([$eid, $m, 'Chuyên cần', 'cc', -1, (int)$sort + 2, time()]);
  }
}

/* Thêm một dòng dựng sẵn vào bảng lương — CHƯA CÓ thì mới thêm, trong một câu
   lệnh. Bảng tổng và bảng từng người cùng mở tháng mới một lúc (hai máy, hai
   thẻ) mà kiểm rồi mới chèn thì đẻ ra hai bộ dòng, trả lương hai lần. */
function shThemDongLuong(int $eid, string $month, string $label, string $source, int $bp, float $qty, float $rate, int $sort): void {
  db()->prepare('INSERT INTO payroll_items (employee_id, month, label, source, department_id, qty, rate, sort, created_at)
                 SELECT ?,?,?,?,?,?,?,?,?
                  WHERE NOT EXISTS (SELECT 1 FROM payroll_items WHERE employee_id = ? AND month = ? AND source = ?
                                       AND department_id = ? AND (label = ? OR ? <> \'hours\'))')
      ->execute([$eid, $month, $label, $source, $bp, $qty, $rate, $sort, time(), $eid, $month, $source, $bp, $label, $source]);
}

/* Dòng tự tính (thâm niên, chuyên cần, việc ngoài luồng) mỗi tháng chỉ có
   MỘT dòng. Lỗi cũ ở chỗ lưu hồ sơ đã để lại dòng thâm niên trùng — đọc tới
   thì BỎ QUA dòng thừa (giữ dòng có ghi chú, không có thì dòng cũ nhất),
   KHÔNG xoá gì trong kho. Dòng "Thâm niên" gõ tay nằm cạnh dòng tự tính cũng
   là cùng một khoản: người theo hợp đồng lấy dòng tự tính, người chưa theo
   hợp đồng lấy dòng gõ tay. */
function shLaThamNienTay(array $r): bool {
  return $r['source'] === 'hours' && $r['label'] === 'Thâm niên' && (int)$r['department_id'] === 0;
}
function shBoDongTrung(array $rows, bool $hdMoi): array {
  $giu = []; $tay = false;
  foreach ($rows as $r) {
    if (shLaThamNienTay($r)) $tay = true;
    $s = $r['source'];
    if (!in_array($s, ['tn', 'cc', 'nl'], true)) continue;
    if (!isset($giu[$s]) || ($giu[$s]['note'] === '' && $r['note'] !== '')) $giu[$s] = $r;
  }
  return array_values(array_filter($rows, function ($r) use ($giu, $tay, $hdMoi) {
    $s = $r['source'];
    if (isset($giu[$s]) && (int)$giu[$s]['id'] !== (int)$r['id']) return false;
    if ($s === 'tn' && !$hdMoi && $tay) return false;
    return !($hdMoi && isset($giu['tn']) && $r['note'] === '' && shLaThamNienTay($r));
  }));
}

/* Giờ công tháng đó, tách theo bộ phận. Trả về [department_id => số giây],
   trong đó khoá 0 là những ca chưa ghi bộ phận (dữ liệu cũ, hoặc người chỉ
   làm một bên nên lúc chấm không hỏi). */
function shGioTheoBoPhan(int $eid, string $month, string $tuNgay = ''): array {
  /* $tuNgay: chỉ tính ca từ ngày đó (bảng lương: bỏ giờ đào tạo trước ngày
     chính thức). Bảng công không truyền → đủ mọi ca như cũ. */
  $st = db()->prepare('SELECT COALESCE(department_id, 0) AS bp,
                              COALESCE(SUM(clock_out_at - clock_in_at), 0) AS secs
                         FROM attendance
                        WHERE employee_id = ? AND work_date LIKE ? AND work_date >= ?
                          AND clock_out_at IS NOT NULL
                        GROUP BY bp');
  $st->execute([$eid, $month . '-%', $tuNgay]);
  $ra = [];
  foreach ($st->fetchAll() as $r) $ra[(int)$r['bp']] = (int)$r['secs'];
  return $ra;
}

/* ---------------- thời gian & giờ công ---------------- */

/* "Hôm nay" theo giờ Việt Nam, dạng YYYY-MM-DD. */
function shToday(?int $at = null): string {
  return date('Y-m-d', $at ?? time());
}

/* Số giờ của một ca, làm tròn 2 số lẻ. Ca chưa chấm ra thì tính tới bây giờ. */
function shHours(array $att, ?int $now = null): float {
  $out = $att['clock_out_at'] ?? null;
  $end = $out !== null ? (int)$out : ($now ?? time());
  return round(max(0, $end - (int)$att['clock_in_at']) / 3600, 2);
}

/* ---------------- tuần làm việc ---------------- */

/* Thứ Hai của tuần chứa ngày đưa vào. Không đưa gì thì lấy TUẦN SAU —
   đăng ký ca rảnh là việc làm trước, mở app ra mà thấy tuần đang chạy thì
   lần nào cũng phải bấm sang tuần kế, mười lần như một. */
function shWeekStart($date = '') {
  $mốc = preg_match('/^\d{4}-\d{2}-\d{2}$/', $date)
       ? strtotime($date)
       : strtotime('+7 days');
  return date('Y-m-d', strtotime('monday this week', $mốc));
}

function shAddDays($date, $n) {
  return date('Y-m-d', strtotime($date . ' +' . (int)$n . ' days'));
}

/* Bảy ngày của tuần, kèm nhãn tiếng Việt để giao diện khỏi phải tự dịch. */
function shWeekDays($week) {
  $thu = ['Thứ 2','Thứ 3','Thứ 4','Thứ 5','Thứ 6','Thứ 7','Chủ nhật'];
  $ra  = [];
  for ($i = 0; $i < 7; $i++) {
    $d = shAddDays($week, $i);
    $ra[] = [
      'date'  => $d,
      'label' => $thu[$i],
      'short' => date('d/m', strtotime($d)),
      'today' => $d === shToday(),
    ];
  }
  return $ra;
}

/* Tuần đã chốt lịch chưa. Chốt rồi thì nhân viên không sửa đăng ký rảnh
   được nữa — sửa sau khi lịch đã dán lên tường thì chỉ gây loạn. */
function shWeekLocked($week) {
  return shSetting('published_' . $week, '') === '1';
}

/* Dựng toàn bộ lưới xếp ca của một tuần: mỗi ô là ngày × ca × bộ phận,
   kèm ai đã được xếp và ai đang rảnh mà làm được bộ phận đó.

   Dùng chung cho cả lệnh xem lưới lẫn lệnh xếp tự động — nếu hai bên tự
   tính lấy, chỉ cần lệch một điều kiện là máy báo "đủ người" trong khi
   màn hình quản lý vẫn đỏ, và không ai hiểu bên nào đúng. */
/* Giới hạn số buổi mỗi người mỗi tuần (tính mọi bộ phận). Mặc định 3–4:
   quán 4 nhân viên, 14 buổi / tuần → 2 người 4 buổi, 2 người 3 buổi, tuần
   sau đổi lại. 0 = không giới hạn. */
function shGioiHanCa(): array {
  return [max(0, (int)shSetting('sched_min', '3')), max(0, (int)shSetting('sched_max', '4'))];
}

/* Số buổi của từng người: tuần đang xem, tuần trước, cả tháng (tháng chứa
   thứ Năm của tuần) đã xếp, và số lần chấm công trong tháng đó. */
function shSoBuoi($week) {
  $het   = shAddDays($week, 6);
  $thang = substr(shAddDays($week, 3), 0, 7);
  $dem = function (string $sql, array $ts) {
    $st = db()->prepare($sql); $st->execute($ts);
    $kq = [];
    foreach ($st->fetchAll(PDO::FETCH_NUM) as $r) $kq[(int)$r[0]] = (int)$r[1];
    return $kq;
  };
  $tuan  = $dem('SELECT employee_id, COUNT(*) FROM assignments WHERE work_date BETWEEN ? AND ? GROUP BY employee_id', [$week, $het]);
  $truoc = $dem('SELECT employee_id, COUNT(*) FROM assignments WHERE work_date BETWEEN ? AND ? GROUP BY employee_id',
                [shAddDays($week, -7), shAddDays($week, -1)]);
  $mth   = $dem("SELECT employee_id, COUNT(*) FROM assignments WHERE substr(work_date, 1, 7) = ? GROUP BY employee_id", [$thang]);
  $lam   = $dem("SELECT employee_id, COUNT(*) FROM attendance WHERE substr(work_date, 1, 7) = ? GROUP BY employee_id", [$thang]);
  $ranh  = $dem('SELECT employee_id, COUNT(DISTINCT work_date || shift_id) FROM availability WHERE work_date BETWEEN ? AND ? GROUP BY employee_id',
                [$week, $het]);
  /* Từng buổi mỗi người đã đăng ký rảnh — để quản lý bấm vào tên là thấy. */
  $dk = [];
  $st = db()->prepare('SELECT DISTINCT employee_id, work_date, shift_id FROM availability
                        WHERE work_date BETWEEN ? AND ? ORDER BY work_date, shift_id');
  $st->execute([$week, $het]);
  foreach ($st->fetchAll(PDO::FETCH_NUM) as $r) $dk[(int)$r[0]][] = $r[1] . '|' . (int)$r[2];
  $ds = [];
  foreach (db()->query("SELECT id, name, role, training FROM employees WHERE active = 1 AND role <> 'counter' ORDER BY name")->fetchAll() as $e) {
    $id = (int)$e['id'];
    $r = ['id' => $id, 'name' => $e['name'], 'dt' => (int)$e['training'], 'week' => $tuan[$id] ?? 0, 'prev' => $truoc[$id] ?? 0,
          'month' => $mth[$id] ?? 0, 'worked' => $lam[$id] ?? 0, 'free' => $ranh[$id] ?? 0,
          'dk' => $dk[$id] ?? []];
    /* Chủ không đứng ca thì khỏi hiện cho rối. */
    if ($e['role'] === 'owner' && !$r['week'] && !$r['month'] && !$r['free'] && !$r['worked']) continue;
    $ds[] = $r;
  }
  [$min, $max] = shGioiHanCa();
  return ['rows' => $ds, 'month' => $thang, 'min' => $min, 'max' => $max];
}

function shScheduleData($week) {
  $het    = shAddDays($week, 6);
  $shifts = db()->query('SELECT * FROM shifts WHERE active = 1 ORDER BY sort')->fetchAll();
  $depts  = db()->query('SELECT * FROM departments ORDER BY sort, name')->fetchAll();

  /* Ai rảnh ca nào, và nhận bên nào. department_id = 0 nghĩa là bên nào
     cũng được — người chỉ làm một bộ phận, hoặc đăng ký từ bản cũ. */
  $st = db()->prepare('SELECT v.work_date, v.shift_id, v.department_id, e.id, e.name, e.training
                         FROM availability v
                         JOIN employees e ON e.id = v.employee_id AND e.active = 1
                        WHERE v.work_date BETWEEN ? AND ?
                        ORDER BY e.name');
  $st->execute([$week, $het]);
  $ranh = [];
  foreach ($st->fetchAll() as $r)
    $ranh[$r['work_date'] . '|' . $r['shift_id']][] =
      ['id' => (int)$r['id'], 'name' => $r['name'], 'bp' => (int)$r['department_id'], 'dt' => (int)$r['training']];

  /* Ai đã được xếp */
  $st = db()->prepare('SELECT a.*, e.name, e.training FROM assignments a
                         JOIN employees e ON e.id = a.employee_id
                        WHERE a.work_date BETWEEN ? AND ?
                        ORDER BY e.name');
  $st->execute([$week, $het]);
  $xep = [];
  foreach ($st->fetchAll() as $r)
    $xep[$r['work_date'] . '|' . $r['shift_id'] . '|' . $r['department_id']][] =
      ['id' => (int)$r['employee_id'], 'name' => $r['name'], 'dt' => (int)$r['training']];

  /* Nhân viên nào thuộc bộ phận nào. Ai chưa gán bộ phận nào thì coi như
     làm được hết — quán nhỏ, người ít, ai cũng đỡ được việc của nhau. */
  $thuoc = [];
  foreach (db()->query('SELECT * FROM employee_departments')->fetchAll() as $r)
    $thuoc[(int)$r['employee_id']][(int)$r['department_id']] = true;

  $can = [];
  foreach (db()->query('SELECT * FROM slot_requirements')->fetchAll() as $r)
    $can[$r['work_date'] . '|' . $r['shift_id'] . '|' . $r['department_id']] = (int)$r['min_staff'];

  $slots = [];
  foreach (shWeekDays($week) as $d) {
    foreach ($shifts as $s) {
      foreach ($depts as $p) {
        $key   = $d['date'] . '|' . $s['id'] . '|' . $p['id'];
        $keyCa = $d['date'] . '|' . $s['id'];
        $chung = '*|' . $s['id'] . '|' . $p['id'];

        /* Rảnh ca này VÀ nhận đúng bên này. Ai đăng ký kèm bộ phận thì
           chỉ hiện ở đúng bộ phận đó — họ đã nói rõ tuần này nhận bên nào,
           xếp sang bên khác là xếp trái ý. Ai để 0 thì hiện ở mọi bên họ
           làm được, như trước. */
        $duocPhep = [];
        $daCo     = [];
        foreach (isset($ranh[$keyCa]) ? $ranh[$keyCa] : [] as $ng) {
          if (isset($thuoc[$ng['id']]) && !isset($thuoc[$ng['id']][(int)$p['id']])) continue;
          if ($ng['bp'] !== 0 && $ng['bp'] !== (int)$p['id']) continue;
          /* Một người có thể có nhiều dòng cho cùng một buổi (nhận cả gym
             lẫn barber). Ở một ô cụ thể thì họ chỉ được hiện một lần. */
          if (isset($daCo[$ng['id']])) continue;
          $daCo[$ng['id']] = true;
          $duocPhep[] = ['id' => $ng['id'], 'name' => $ng['name'], 'dt' => $ng['dt']];
        }

        $slots[] = [
          'date'          => $d['date'],
          'shift_id'      => (int)$s['id'],
          'department_id' => (int)$p['id'],
          'min_staff'     => isset($can[$key]) ? $can[$key]
                           : (isset($can[$chung]) ? $can[$chung] : 1),
          'assigned'      => isset($xep[$key]) ? $xep[$key] : [],
          /* Số người TÍNH vào chỗ: người đang đào tạo đi kèm, không thay
             được người đứng ca. */
          'filled'        => count(array_filter(isset($xep[$key]) ? $xep[$key] : [], function ($n) { return !$n['dt']; })),
          'available'     => $duocPhep,
        ];
      }
    }
  }

  return [
    'week'        => $week,
    'days'        => shWeekDays($week),
    'shifts'      => $shifts,
    'departments' => $depts,
    'slots'       => $slots,
    'published'   => shWeekLocked($week),
    'counts'      => shSoBuoi($week),
  ];
}

/* ---------------- cờ & nhật ký ---------------- */

function shAddFlag(int $attendanceId, string $flag): void {
  $st = db()->prepare('SELECT flags FROM attendance WHERE id = ?');
  $st->execute([$attendanceId]);
  $cur = array_filter(explode(',', (string)$st->fetchColumn()));
  if (in_array($flag, $cur, true)) return;
  $cur[] = $flag;
  db()->prepare('UPDATE attendance SET flags = ? WHERE id = ?')
      ->execute([implode(',', $cur), $attendanceId]);
}

/* Gỡ một cờ. Dùng khi quản lý đã sửa xong cái làm nó nổi lên — ca quên
   chấm ra mà đã điền giờ ra thì không còn là "quên" nữa, để nguyên cờ thì
   danh sách "cần xem lại" không bao giờ vơi và người ta thôi nhìn nó. */
function shDelFlag(int $attendanceId, string $flag): void {
  $st = db()->prepare('SELECT flags FROM attendance WHERE id = ?');
  $st->execute([$attendanceId]);
  $cur = array_filter(explode(',', (string)$st->fetchColumn()));
  $moi = array_values(array_filter($cur, function ($f) use ($flag) { return $f !== $flag; }));
  if (count($moi) === count($cur)) return;
  db()->prepare('UPDATE attendance SET flags = ? WHERE id = ?')
      ->execute([implode(',', $moi), $attendanceId]);
}

function shAudit(?int $employeeId, string $action, string $detail = ''): void {
  db()->prepare('INSERT INTO audit_log (employee_id, action, detail, ip, created_at)
                 VALUES (?,?,?,?,?)')
      ->execute([$employeeId, $action, $detail, shClientIp(), time()]);
}

/* ---------------- sao lưu ---------------- */

/* Mỗi ngày một bản chụp TOÀN BỘ cơ sở dữ liệu (hội viên, gói, két, chấm
   công, vân tay, ảnh…), nén gzip, cất trong data/saoluu — thư mục đã chặn
   tải qua web (data/.htaccess). Chủ tải về máy từ màn Thêm → Sao lưu.

   Không phụ thuộc cron: lệnh API đầu tiên sau 2 giờ sáng (thường là lúc
   mở quán) tự làm, SAU KHI đã trả lời người dùng nên không ai phải chờ.
   cron.php có cũng gọi luôn cho chắc. */
function shThuMucSaoLuu(): string {
  global $DB_FILE;
  $d = dirname($DB_FILE) . '/saoluu';
  if (!is_dir($d)) @mkdir($d, 0700, true);
  return $d;
}

function shDsSaoLuu(): array {
  $ds = [];
  foreach (glob(shThuMucSaoLuu() . '/shifthub-*.sqlite.gz') ?: [] as $f) {
    if (!preg_match('/^shifthub-(\d{4}-\d{2}-\d{2})(-\d{4})?\.sqlite\.gz$/', basename($f), $m)) continue;
    $ds[] = ['name' => basename($f), 'date' => $m[1], 'size' => (int)filesize($f), 'at' => (int)filemtime($f)];
  }
  usort($ds, function ($a, $b) { return strcmp($b['name'], $a['name']); });
  return $ds;
}

/* Dọn mỗi ngày một lần, đi kèm sao lưu: phiên đăng nhập bỏ lâu, nhật ký quá
   một năm. Trước đây chỉ cron.php làm, mà máy chủ chưa đặt cron bao giờ. */
function shDonDep(): array {
  $ra = [];
  $st = db()->prepare('DELETE FROM sessions WHERE last_seen < ?');
  $st->execute([time() - SH_PHIEN_NGAY * 86400]);
  if ($st->rowCount()) $ra[] = 'xoá ' . $st->rowCount() . ' phiên đăng nhập bỏ lâu';
  $st = db()->prepare('DELETE FROM audit_log WHERE created_at < ?');
  $st->execute([time() - 365 * 86400]);
  if ($st->rowCount()) $ra[] = 'xoá ' . $st->rowCount() . ' dòng nhật ký cũ';
  return $ra;
}

/* Giữ: mọi bản trong 7 ngày gần nhất, bản Chủ nhật trong 5 tuần, bản ngày
   1 hằng tháng trong 6 tháng, và luôn giữ 3 bản mới nhất. Còn lại xoá —
   mỗi bản cỡ trăm MB (ảnh khách không nén nhỏ được). */
function shDonSaoLuu(): void {
  $hom = strtotime(shToday());
  foreach (shDsSaoLuu() as $i => $b) {
    $t = strtotime($b['date']);
    $tuoi = (int)round(($hom - $t) / 86400);
    $giu = $i < 3 || $tuoi < 7
        || ((int)date('w', $t) === 0 && $tuoi < 35)
        || (date('j', $t) === '1' && $tuoi < 186);
    if (!$giu) @unlink(shThuMucSaoLuu() . '/' . $b['name']);
  }
}

/* $ep = true: chủ bấm "Sao lưu ngay". Trả về tên file, hoặc null nếu chưa
   tới lúc / đang có bản khác chạy. */
function shSaoLuu(bool $ep = false): ?string {
  $hom = shToday();
  if (!$ep && (shSetting('backup_last', '') === $hom || (int)date('G') < 2)) return null;
  $dir  = shThuMucSaoLuu();
  $khoa = @fopen($dir . '/.khoa', 'c');
  if (!$khoa || !flock($khoa, LOCK_EX | LOCK_NB)) return null;
  @set_time_limit(600);
  $ten = 'shifthub-' . $hom . ($ep ? '-' . date('Hi') : '') . '.sqlite';
  $tam = $dir . '/.' . $ten . '.tmp';
  try {
    if (!$ep && shSetting('backup_last', '') === $hom) return null;
    @unlink($tam);
    try {
      db()->exec('VACUUM INTO ' . db()->quote($tam));        // SQLite ≥ 3.27: bản chụp nhất quán
    } catch (Throwable $e) {
      /* SQLite cũ: giữ khoá ghi trong lúc chép file — không ai ghi chen vào giữa. */
      global $DB_FILE;
      db()->exec('BEGIN IMMEDIATE');
      try { if (!@copy($DB_FILE, $tam)) throw new RuntimeException('không chép được file dữ liệu'); }
      finally { db()->exec('COMMIT'); }
    }
    $gz  = $dir . '/' . $ten . '.gz';
    $vao = fopen($tam, 'rb');
    $ra  = gzopen($gz . '.tmp', 'wb6');
    while (!feof($vao)) gzwrite($ra, (string)fread($vao, 1 << 20));
    fclose($vao); gzclose($ra);
    @unlink($tam);
    if (!@rename($gz . '.tmp', $gz)) throw new RuntimeException('không ghi được bản sao lưu');
    shSetSetting('backup_last', $hom);
    shSetSetting('backup_error', '');
    shDonSaoLuu();
    return basename($gz);
  } catch (Throwable $e) {
    @unlink($tam); @unlink($dir . '/' . $ten . '.gz.tmp');
    shSetSetting('backup_error', date('d/m H:i') . ' ' . $e->getMessage());
    if ($ep) throw $e;
    return null;
  } finally {
    flock($khoa, LOCK_UN); fclose($khoa);
  }
}
