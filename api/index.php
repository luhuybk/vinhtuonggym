<?php
/* ============================================================
   index.php — cửa duy nhất app gọi vào.

   Mọi lệnh đi bằng POST JSON: {"action":"clock_in", ...}
   và luôn trả JSON {"ok":true, ...} hoặc {"ok":false,"error":"..."}.

   Quy tắc không phá: giờ chấm công do server sinh bằng time().
   Không có action nào ở đây nhận giờ do máy người dùng gửi lên.
   Muốn sửa giờ thì đi đường "edit_request" — có duyệt, có lưu vết.
   ============================================================ */
declare(strict_types=1);

header('Content-Type: application/json; charset=utf-8');
header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: no-referrer');

function out(array $data, int $code = 200) {
  if (empty($data['ok']) && class_exists('ShKho', false)) ShKho::boDo();
  http_response_code($code);
  echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
  exit;
}

require __DIR__ . '/lib.php';

/* ---------------- đọc yêu cầu ---------------- */

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST')
  out(['ok' => false, 'error' => 'Chỉ nhận POST.'], 405);

$raw = file_get_contents('php://input') ?: '';
if (strlen($raw) > 8 * 1024 * 1024)          // ảnh selfie đã nén rồi, 8MB là quá rộng rãi
  out(['ok' => false, 'error' => 'Dữ liệu gửi lên lớn quá.'], 413);

$req = json_decode($raw, true);
if (!is_array($req)) out(['ok' => false, 'error' => 'Dữ liệu gửi lên không đọc được.'], 400);

$action = (string)($req['action'] ?? '');
function inp(string $k, $default = null) { global $req; return $req[$k] ?? $default; }

/* Sao lưu mỗi ngày: chạy SAU khi đã trả lời xong (out() gọi exit → tới
   đây), người bấm không phải chờ. shSaoLuu tự bỏ qua nếu hôm nay đã có bản. */
register_shutdown_function(function () {
  try {
    if (shSetting('backup_last', '') === shToday() || (int)date('G') < 2) return;
    ignore_user_abort(true);
    if (function_exists('fastcgi_finish_request')) fastcgi_finish_request();
    elseif (function_exists('litespeed_finish_request')) litespeed_finish_request();
    if (shSaoLuu() !== null) shDonDep();
  } catch (Throwable $e) { /* sao lưu hỏng không được làm hỏng lệnh chính */ }
});

/* Ca bỏ quên: đóng ngay tại đây, không chờ cron (máy chủ có thể chưa đặt
   cron bao giờ). Hỏng thì bỏ qua — không được làm hỏng lệnh chính. */
if ($action !== 'login') { try { shDongCaQuen(); } catch (Throwable $e) {} }

/* ---------------- các lệnh ---------------- */

switch ($action) {

/* ===== đăng nhập ===== */

case 'login': {
  $phone = shPhone((string)inp('phone', ''));
  $pin   = shPass((string)inp('password', inp('pin', '')));   // 'pin' giữ lại cho bản cũ

  if ($phone === '' || $pin === '')
    out(['ok' => false, 'error' => 'Nhập số điện thoại và mật khẩu.'], 400);

  $left = shXinThu($phone);
  if ($left > 0)
    out(['ok' => false, 'error' => 'Sai nhiều lần quá. Thử lại sau ' . ceil($left / 60) . ' phút.'], 429);

  $st = db()->prepare('SELECT * FROM employees WHERE phone = ?');
  $st->execute([$phone]);
  $emp = $st->fetch();

  /* Nói thẳng hỏng ở đâu: không có số, đã nghỉ việc, hay sai mật khẩu.

     Sách vở bảo gộp làm một câu để người ngoài không dò ra số nào có trong
     hệ thống. Ở đây thì cái giá đó không đáng: quán có mười mấy người, số
     điện thoại của nhau ai cũng biết, còn người gõ mãi không vào được thì
     không có cách nào biết mình sai chỗ nào. Chặn dò vẫn giữ nguyên: sai 5
     lần là khoá 5 phút, nên biết số cũng chẳng dò ra mật khẩu. */
  if (!$emp) {
    out(['ok' => false,
         'error' => 'Không có tài khoản nào dùng số ' . $phone . '. Nhờ quản lý mở mục Nhân viên xem lại số đã lưu.'], 401);
  }
  if ((int)$emp['active'] !== 1) {
    out(['ok' => false,
         'error' => 'Tài khoản này đang tắt (đã nghỉ việc). Nhờ quản lý bật lại ở mục Nhân viên.'], 401);
  }
  if (!shVerifyPin($pin, $emp['pin_hash']))
    out(['ok' => false, 'error' => 'Sai mật khẩu. Quên thì nhờ quản lý đặt lại giúp.'], 401);

  /* Đúng mật khẩu. Từ đây kiểm và ghi trong một lượt giữ sổ. Trong lúc dò, chủ có thể vừa đổi
     mật khẩu hay tắt tài khoản này và đã đá mọi máy đang mở: xem lại lần cuối, không thì máy
     này lọt vào sau. Hai máy cùng vào tài khoản máy quầy thì cũng chỉ một máy được. */
  db()->beginTransaction();
  $st = db()->prepare('SELECT pin_hash, active FROM employees WHERE id = ?');
  $st->execute([(int)$emp['id']]);
  $nay = $st->fetch();
  if (!$nay || (int)$nay['active'] !== 1 || $nay['pin_hash'] !== $emp['pin_hash'])
    out(['ok' => false, 'error' => 'Tài khoản này vừa được đổi. Đăng nhập lại nhé.'], 401);
  shClearLoginFails($phone);

  /* Máy quầy chỉ một thiết bị. Đang có máy đăng nhập rồi thì mật khẩu cũng
     không mở thêm được máy thứ hai — lộ mật khẩu ra ngoài cũng vô ích. Muốn
     chuyển máy: chủ / quản lý tạo mã (máy cũ tự văng ra), hoặc đăng xuất
     thiết bị cũ ở mục Nhân viên. */
  if ($emp['role'] === 'counter') {
    $st = db()->prepare('SELECT last_seen FROM sessions WHERE employee_id = ? ORDER BY last_seen DESC LIMIT 1');
    $st->execute([(int)$emp['id']]);
    $cuoi = $st->fetchColumn();
    if ($cuoi !== false) {
      shAudit((int)$emp['id'], 'login_blocked', 'máy quầy đã đăng nhập ở thiết bị khác — chặn mật khẩu từ ' . shClientIp());
      db()->commit();
      out(['ok' => false, 'code' => 'counter_busy',
           'error' => 'Máy quầy đang đăng nhập trên một thiết bị khác (dùng lần cuối ' . date('H:i d/m', (int)$cuoi) . '). '
                    . 'Mỗi lúc chỉ một máy. Cần chuyển máy thì nhờ chủ / quản lý tạo mã đăng nhập.'], 409);
    }
  }

  $token = shNewSession((int)$emp['id']);
  shAudit((int)$emp['id'], 'login');
  db()->commit();

  /* Cùng một máy mà tuần này phải vào lại nhiều lần: trình duyệt của máy đó
     không giữ đăng nhập (tab riêng tư, mở trong Zalo…). Bấm "Thoát" thì phiên
     cũ đã xoá nên không tính vào đây. App dựa vào số này để chỉ cách sửa. */
  $st = db()->prepare('SELECT COUNT(*) FROM sessions WHERE employee_id = ? AND user_agent = ? AND created_at > ?');
  $st->execute([(int)$emp['id'], substr((string)($_SERVER['HTTP_USER_AGENT'] ?? ''), 0, 200), time() - 7 * 86400]);

  out(['ok' => true, 'token' => $token, 'vao_lai' => (int)$st->fetchColumn(), 'user' => [
    'id' => (int)$emp['id'], 'name' => $emp['name'], 'role' => $emp['role'],
  ]]);
}

case 'logout': {
  $u = shRequireUser();
  /* Máy quầy: nhân viên không có mật khẩu của tài khoản này, lỡ tay đăng
     xuất là cả quầy đứng chờ chủ tới. Nên muốn đăng xuất phải có số + mật
     khẩu của chủ / quản lý ngay tại máy. */
  if ($u['role'] === 'counter') {
    $so = shPhone((string)inp('mgr_phone', ''));
    $mk = shPass((string)inp('mgr_password', ''));
    if ($so === '' || $mk === '')
      out(['ok' => false, 'code' => 'need_manager', 'error' => 'Đăng xuất máy quầy cần số điện thoại + mật khẩu của chủ / quản lý.'], 403);
    $left = shXinThu($so);
    if ($left > 0) out(['ok' => false, 'error' => 'Sai nhiều lần quá. Thử lại sau ' . ceil($left / 60) . ' phút.'], 429);
    $st = db()->prepare("SELECT * FROM employees WHERE phone = ? AND active = 1 AND deleted = 0 AND role IN ('owner', 'manager')");
    $st->execute([$so]);
    $ql = $st->fetch();
    if (!$ql || !shVerifyPin($mk, $ql['pin_hash']))
      out(['ok' => false, 'error' => 'Sai số hoặc mật khẩu của chủ / quản lý.'], 403);
    shClearLoginFails($so);
    shAudit((int)$ql['id'], 'counter_logout', 'đăng xuất máy quầy ' . $u['name']);
  }
  db()->prepare('DELETE FROM sessions WHERE token_hash = ?')->execute([$u['token_hash']]);
  out(['ok' => true]);
}

/* Máy quầy lỡ bị đăng xuất: chủ / quản lý tạo mã 6 số trên điện thoại (màn
   Nhân viên → tài khoản máy quầy), người ở quầy gõ mã vào màn đăng nhập là
   vào lại — không cần chủ có mặt, nhân viên vẫn không biết mật khẩu.
   Mã dùng một lần, sống 10 phút, sai 5 lần là huỷ. */
case 'counter_code': {
  $u  = shRequireManager();
  $id = (int)inp('id', 0);
  $st = db()->prepare("SELECT id, name FROM employees WHERE id = ? AND role = 'counter' AND active = 1 AND deleted = 0");
  $st->execute([$id]);
  $q = $st->fetch();
  if (!$q) out(['ok' => false, 'error' => 'Không có tài khoản máy quầy này (hoặc đang tắt).'], 404);
  $ma  = str_pad((string)random_int(0, 999999), 6, '0', STR_PAD_LEFT);
  $het = time() + 600;
  shSetSetting('counter_login', json_encode(['h' => hash('sha256', $ma), 'eid' => (int)$q['id'], 'exp' => $het, 'sai' => 0]));
  shAudit((int)$u['id'], 'counter_code', 'tạo mã đăng nhập cho ' . $q['name']);
  out(['ok' => true, 'code' => $ma, 'expires_at' => $het, 'name' => $q['name']]);
}

case 'counter_code_login': {
  $ma = preg_replace('/\D/', '', (string)inp('code', ''));
  if (strlen($ma) !== 6) out(['ok' => false, 'error' => 'Mã gồm 6 chữ số.'], 400);
  /* So mã và đếm lần sai trong một lượt giữ sổ, không thì bắn cả chùm cùng lúc là thử được
     nhiều hơn 5 mã. Trả lỗi thì sổ tự bỏ phần đang ghi, nên chỗ nào có ghi phải commit trước. */
  db()->beginTransaction();
  $left = shLockLeft('ma-may-quay');
  if ($left > 0) out(['ok' => false, 'error' => 'Sai nhiều lần quá. Thử lại sau ' . ceil($left / 60) . ' phút.'], 429);
  $c = json_decode((string)shSetting('counter_login', ''), true);
  if (!is_array($c) || (int)$c['exp'] < time())
    out(['ok' => false, 'error' => 'Mã đã hết hạn hoặc chưa có — nhờ chủ / quản lý tạo mã mới.'], 401);
  if (!hash_equals((string)$c['h'], hash('sha256', $ma))) {
    shNoteLoginFail('ma-may-quay');
    $c['sai'] = (int)$c['sai'] + 1;
    shSetSetting('counter_login', $c['sai'] >= 5 ? '' : json_encode($c));
    db()->commit();
    out(['ok' => false, 'error' => $c['sai'] >= 5 ? 'Sai 5 lần — mã đã bị huỷ, nhờ chủ tạo mã mới.' : 'Sai mã.'], 401);
  }
  shSetSetting('counter_login', '');
  $st = db()->prepare("SELECT * FROM employees WHERE id = ? AND role = 'counter' AND active = 1 AND deleted = 0");
  $st->execute([(int)$c['eid']]);
  $emp = $st->fetch();
  if (!$emp) {
    db()->commit();
    out(['ok' => false, 'error' => 'Tài khoản máy quầy không còn dùng được.'], 401);
  }
  shClearLoginFails('ma-may-quay');
  /* Một thiết bị: vào bằng mã thì máy cũ (nếu còn) văng ra. Nhân viên lấy mã
     mở trên điện thoại riêng thì máy tính ở quầy bị đăng xuất ngay — lộ ra
     liền, và chủ thấy thiết bị lạ ở mục Nhân viên. */
  db()->prepare('DELETE FROM sessions WHERE employee_id = ?')->execute([(int)$emp['id']]);
  $token = shNewSession((int)$emp['id'], 'code');
  shAudit((int)$emp['id'], 'login', 'bằng mã máy quầy · ' . shClientIp() . ' · ' . substr((string)($_SERVER['HTTP_USER_AGENT'] ?? ''), 0, 80));
  db()->commit();
  out(['ok' => true, 'token' => $token, 'user' => ['id' => (int)$emp['id'], 'name' => $emp['name'], 'role' => $emp['role']]]);
}

/* Ai cũng tự đổi được mật khẩu của mình, nhưng phải nhập mật khẩu cũ —
   để người nhặt được cái điện thoại đang mở sẵn app không đổi luôn mật
   khẩu rồi khoá chính chủ ra ngoài. */
case 'change_password': {
  $u  = shRequireUser();
  $cu  = shPass((string)inp('old_password', ''));
  $moi = shPass((string)inp('new_password', ''));

  $left = shXinThu((string)$u['phone']);
  if ($left > 0) out(['ok' => false, 'error' => 'Sai nhiều lần quá. Thử lại sau ' . ceil($left / 60) . ' phút.'], 429);
  if (!shVerifyPin($cu, $u['pin_hash']))
    out(['ok' => false, 'error' => 'Mật khẩu hiện tại không đúng.'], 401);
  shClearLoginFails((string)$u['phone']);
  if (mb_strlen($moi) < SH_MIN_PASSWORD)
    out(['ok' => false, 'error' => 'Mật khẩu mới phải từ ' . SH_MIN_PASSWORD . ' ký tự trở lên.'], 400);
  if ($moi === $cu)
    out(['ok' => false, 'error' => 'Mật khẩu mới trùng mật khẩu cũ.'], 400);

  db()->prepare('UPDATE employees SET pin_hash = ? WHERE id = ?')
      ->execute([shMakePin($moi), (int)$u['id']]);

  /* Đá mọi thiết bị khác ra, giữ lại đúng phiên đang dùng. Đổi mật khẩu
     thường là vì nghi có người biết mất — mà phiên cũ vẫn sống thì đổi
     xong cũng bằng thừa. */
  db()->prepare('DELETE FROM sessions WHERE employee_id = ? AND token_hash <> ?')
      ->execute([(int)$u['id'], $u['token_hash']]);

  shAudit((int)$u['id'], 'change_password');
  out(['ok' => true]);
}

case 'me': {
  $u = shRequireUser();
  out(['ok' => true, 'user' => [
    'id' => (int)$u['id'], 'name' => $u['name'], 'role' => $u['role'],
  ]]);
}

/* ===== màn hình mã ở quầy ===== */

/* Máy đặt ở quầy gọi lệnh này vài giây một lần để lấy mã đang hiệu lực.
   Trả kèm số giây còn lại để màn hình vẽ vòng đếm ngược cho khớp.

   Chỉ quản lý mới mở được — nếu ai cũng gọi được thì ngồi nhà cũng lấy
   được mã, hỏng toàn bộ ý nghĩa của việc phải có mặt ở quán. */
case 'qr_code': {
  /* Hai đường vào: quản lý đang đăng nhập, hoặc chiếc máy đặt ở quầy đã
     được cấp khoá riêng. Có đường thứ hai thì màn hình quầy tự sống —
     không cần chủ quán có mặt để đăng nhập mỗi sáng. */
  $kiosk = (string)inp('kiosk_token', '');
  $saved = shSetting('kiosk_token_hash', '');
  $laMayQuay = $kiosk !== '' && $saved !== '' && hash_equals($saved, hash('sha256', $kiosk));

  /* Tài khoản Máy quầy cũng xem được: nó nằm sẵn trên máy tính ở quầy, đúng
     chỗ nhân viên đứng nhìn mã. Nhân viên thường thì không — xem được mã
     trên điện thoại riêng là chấm công từ nhà được. */
  if (!$laMayQuay) {
    $u = shRequireUser();
    if (!in_array($u['role'], ['manager', 'owner', 'counter'], true))
      shFail('Mã chấm công chỉ hiện ở máy quầy.', 403);
  }

  $now = time();
  $w   = shWindow($now);
  out([
    'ok'     => true,
    'code'   => shCode($w),
    'expires_in' => SH_CODE_PERIOD - ($now % SH_CODE_PERIOD),
    'period' => SH_CODE_PERIOD,
  ]);
}

/* Cấp khoá cho máy ở quầy. Trả về đường dẫn dán một lần vào máy đó, từ đó
   nó tự hiện mã mãi mãi. Khoá này CHỈ mở được lệnh qr_code — máy quầy hay
   bị người lạ nghịch, nên nó không được xem giờ công hay sửa gì cả. */
case 'kiosk_link': {
  $u = shRequireManager();
  $token = bin2hex(random_bytes(24));
  shSetSetting('kiosk_token_hash', hash('sha256', $token));
  shAudit((int)$u['id'], 'kiosk_link', 'cấp khoá mới cho máy quầy');
  out(['ok' => true, 'token' => $token]);
}

case 'kiosk_revoke': {
  $u = shRequireManager();
  shSetSetting('kiosk_token_hash', '');
  shAudit((int)$u['id'], 'kiosk_revoke', 'thu hồi khoá máy quầy');
  out(['ok' => true]);
}

/* ===== cài đặt ===== */

case 'settings_get': {
  shRequireManager();
  out(['ok' => true, 'settings' => [
    'punch_mode'    => shSetting('punch_mode', 'gps'),
    'shop_lat'      => shSetting('shop_lat'),
    'shop_lng'      => shSetting('shop_lng'),
    'shop_radius_m' => (int)shSetting('shop_radius_m', '100'),
    'has_kiosk'     => shSetting('kiosk_token_hash', '') !== '',
  ]]);
}

case 'settings_save': {
  $u = shRequireManager();

  if (in_array(inp('punch_mode'), ['gps', 'code', 'both'], true))
    shSetSetting('punch_mode', (string)inp('punch_mode'));

  /* Toạ độ đặt bằng cách đứng tại quán bấm "Lấy vị trí hiện tại" — gõ tay
     số thập phân 6 chữ số thì sai một chữ là lệch cả cây số. */
  if (inp('shop_lat') !== null && inp('shop_lng') !== null) {
    $lat = (float)inp('shop_lat');
    $lng = (float)inp('shop_lng');
    if ($lat < -90 || $lat > 90 || $lng < -180 || $lng > 180)
      out(['ok' => false, 'error' => 'Toạ độ không hợp lệ.'], 400);
    shSetSetting('shop_lat', (string)$lat);
    shSetSetting('shop_lng', (string)$lng);
  }

  if (inp('shop_radius_m') !== null) {
    $r = (int)inp('shop_radius_m');
    /* Dưới 50m là tự chuốc khổ: GPS trong nhà lệch 20–50m là bình thường,
       đặt chặt quá thì nhân viên đứng ngay trong quán vẫn bị chặn. */
    if ($r < 50 || $r > 2000)
      out(['ok' => false, 'error' => 'Bán kính nên trong khoảng 50m đến 2000m.'], 400);
    shSetSetting('shop_radius_m', (string)$r);
  }

  shAudit((int)$u['id'], 'settings_save');
  out(['ok' => true]);
}

/* ===== chấm công ===== */

case 'clock_in': {
  $u   = shRequireUser();
  $now = time();
  if ($u['role'] === 'counter')
    out(['ok' => false, 'error' => 'Đây là tài khoản máy quầy — mỗi người chấm công trên điện thoại của mình.'], 403);

  /* Kiểm tra "được phép chấm chưa" trước khi đụng vào cơ sở dữ liệu.
     Sai điều kiện thì shGuardPunch() dừng luôn, không rơi xuống dưới. */
  [$w, $lat, $lng, $dist, $far] = shGuardPunch((int)$u['id']);

  db()->beginTransaction();
  $st = db()->prepare('SELECT id, clock_in_at FROM attendance
                        WHERE employee_id = ? AND clock_out_at IS NULL');
  $st->execute([(int)$u['id']]);
  if ($open = $st->fetch())
    out(['ok' => false,
         'error' => 'Bạn đang trong ca từ ' . date('H:i', (int)$open['clock_in_at']) . '. Bấm "Ra ca" trước đã.'], 409);

  /* Bộ phận: chỉ nhận bên mà người này thực sự làm được. Không kiểm thì ai
     cũng khai bừa được bên có hệ số cao hơn. Người chỉ làm một bên thì giao
     diện không hỏi, và máy chủ tự điền cho — để cuối tháng vẫn tách được
     giờ mà không phiền họ mỗi lần vào ca. */
  $bp = inp('department_id') !== null ? (int)inp('department_id') : 0;
  if ($bp > 0 && !shCoBoPhan((int)$u['id'], $bp))
    out(['ok' => false, 'error' => 'Bạn không được xếp vào bộ phận này.'], 403);
  if ($bp <= 0) {
    $ds = shDeptsOf((int)$u['id']);
    /* Đúng một bộ phận thì không có gì để chọn — điền luôn. Nhiều hơn một
       mà không chọn thì để trống, quản lý sẽ thấy và sửa; đoán hộ ở đây là
       đoán vào tiền lương của người ta. */
    $st = db()->prepare('SELECT COUNT(*) FROM employee_departments WHERE employee_id = ?');
    $st->execute([(int)$u['id']]);
    $bp = ((int)$st->fetchColumn() === 1) ? (int)$ds[0]['id'] : 0;
  }

  $photo = shSavePhoto((string)inp('photo', ''), (int)$u['id'], 'in');

  db()->prepare('INSERT INTO attendance
      (employee_id, work_date, clock_in_at, department_id,
       in_method, in_code_window, in_lat, in_lng, in_dist_m, in_photo, in_ip,
       flags, created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)')
    ->execute([
      (int)$u['id'], shToday($now), $now,
      $bp > 0 ? $bp : null,
      (string)inp('method', 'code'), $w, $lat, $lng, $dist, $photo, shClientIp(),
      $far ? 'FAR_AWAY' : '', $now,
    ]);

  shAudit((int)$u['id'], 'clock_in', $dist !== null ? "cách quán {$dist}m" : '');
  db()->commit();
  out(['ok' => true, 'at' => $now, 'time' => date('H:i', $now), 'far' => $far]);
}

case 'clock_out': {
  $u   = shRequireUser();
  $now = time();
  if ($u['role'] === 'counter')
    out(['ok' => false, 'error' => 'Đây là tài khoản máy quầy — mỗi người chấm công trên điện thoại của mình.'], 403);

  [$w, $lat, $lng, $dist, $far] = shGuardPunch((int)$u['id']);

  db()->beginTransaction();
  $st = db()->prepare('SELECT * FROM attendance
                        WHERE employee_id = ? AND clock_out_at IS NULL');
  $st->execute([(int)$u['id']]);
  $att = $st->fetch();
  if (!$att) out(['ok' => false, 'error' => 'Bạn chưa vào ca nên chưa ra được.'], 409);

  /* Quy trình của phòng gym: nhận ca → làm → chốt ca → ra ca. Nhân viên đã
     nhận ca mà chưa chốt thì chưa cho ra — về mất là két của ca đó không ai
     đếm, ca sau phải gánh. Quản lý / chủ thì không chặn. */
  if (!in_array($u['role'], ['manager', 'owner'], true)) {
    $st = db()->prepare("SELECT shift_name FROM shift_checks
                          WHERE kind = 'open' AND close_id IS NULL AND employee_id = ? LIMIT 1");
    $st->execute([(int)$u['id']]);
    $ca = $st->fetchColumn();
    if ($ca !== false)
      out(['ok' => false, 'code' => 'need_close',
           'error' => 'Bạn đang giữ ca ' . $ca . ' — chốt ca (hoặc bàn giao) trước rồi mới chấm công ra.'], 409);
  }

  $photo = shSavePhoto((string)inp('photo', ''), (int)$u['id'], 'out');

  db()->prepare('UPDATE attendance SET
      clock_out_at = ?, out_method = ?, out_code_window = ?,
      out_lat = ?, out_lng = ?, out_dist_m = ?, out_photo = ?, out_ip = ?
     WHERE id = ?')
    ->execute([
      $now, (string)inp('method', 'code'), $w,
      $lat, $lng, $dist, $photo, shClientIp(), (int)$att['id'],
    ]);

  if ($far) shAddFlag((int)$att['id'], 'FAR_AWAY');
  /* Ca dài bất thường thì gắn cờ chứ không sửa — có thể thật, mà cũng có
     thể quên bấm ra hôm qua rồi hôm nay mới bấm. Để quản lý nhìn và quyết. */
  $hours = ($now - (int)$att['clock_in_at']) / 3600;
  if ($hours > SH_MAX_SHIFT_HOURS) shAddFlag((int)$att['id'], 'TOO_LONG');
  /* Ra sau giờ hết ca hơn 1 tiếng: có khi ở lại thật, có khi về từ trưa mà
     chiều quay lại mới nhớ bấm. Vẫn tính công, nhưng để quản lý liếc qua. */
  elseif (($het = shGioHetCa((int)$att['clock_in_at'])) && $now - $het > 3600) shAddFlag((int)$att['id'], 'OUT_LATE');

  shAudit((int)$u['id'], 'clock_out', sprintf('%.2f giờ', $hours));
  db()->commit();
  out(['ok' => true, 'at' => $now, 'time' => date('H:i', $now),
       'hours' => round($hours, 2), 'far' => $far]);
}

/* Nhân viên mở app lên thì thấy ngay: đang trong ca hay chưa, vào lúc mấy
   giờ, tuần này đã làm bao nhiêu tiếng. */
case 'my_status': {
  $u   = shRequireUser();
  $now = time();

  $st = db()->prepare('SELECT * FROM attendance WHERE employee_id = ? AND clock_out_at IS NULL');
  $st->execute([(int)$u['id']]);
  $open = $st->fetch();

  /* Tuần tính từ thứ Hai, đúng cách người ta nói "tuần này". */
  $monday = date('Y-m-d', strtotime('monday this week', $now));
  $st = db()->prepare('SELECT COALESCE(SUM(clock_out_at - clock_in_at), 0)
                         FROM attendance
                        WHERE employee_id = ? AND work_date >= ? AND clock_out_at IS NOT NULL');
  $st->execute([(int)$u['id'], $monday]);
  $weekSec = (int)$st->fetchColumn();

  /* Người làm được nhiều bên thì lúc vào ca phải nói rõ hôm nay trực bên
     nào — không thì cuối tháng không tách được giờ để trả đúng giá. */
  $boPhan = shDeptsOf((int)$u['id']);

  /* Bên trực gần nhất, để chọn sẵn cho lần vào ca tới. Phần lớn ngày người
     ta trực đúng bên hôm qua; bắt chọn lại từ đầu mỗi sáng chỉ tổ làm phiền,
     mà lựa chọn vẫn nằm ngay trên nút nên đổi lúc nào cũng được. */
  $st = db()->prepare('SELECT department_id FROM attendance
                        WHERE employee_id = ? AND department_id IS NOT NULL
                        ORDER BY clock_in_at DESC LIMIT 1');
  $st->execute([(int)$u['id']]);
  $bpGanNhat = $st->fetchColumn();

  $bpDangLam = null;
  if ($open && $open['department_id'] !== null) {
    $st = db()->prepare('SELECT name FROM departments WHERE id = ?');
    $st->execute([(int)$open['department_id']]);
    $bpDangLam = $st->fetchColumn() ?: null;
  }

  out([
    'ok'        => true,
    /* Giao diện cần biết quán đang dùng lối nào để hỏi đúng thứ cần hỏi:
       chế độ 'gps' thì đừng bắt nhân viên đi tìm mã làm gì. */
    'punch_mode'=> shSetting('punch_mode', 'gps'),
    'in_shift'  => (bool)$open,
    'since'     => $open ? (int)$open['clock_in_at'] : null,
    'since_time'=> $open ? date('H:i', (int)$open['clock_in_at']) : null,
    'today_open_hours' => $open ? shHours($open, $now) : 0,
    'week_hours'=> round($weekSec / 3600, 2),
    'departments'   => $boPhan,
    'department'    => $bpDangLam,
    'department_id' => $open && $open['department_id'] !== null
                     ? (int)$open['department_id'] : null,
    'last_department_id' => $bpGanNhat === false ? null : (int)$bpGanNhat,
    'forgot'    => shCaQuenCuaToi((int)$u['id']),
    'sotay'     => shSoTayMoi((int)$u['id']),
  ]);
}

/* Nhân viên quên chấm ra tự báo giờ về thật. Chưa tính công ngay — quản lý
   bấm duyệt (màn Hôm nay) thì mới thành giờ ra. */
case 'forgot_claim': {
  $u  = shRequireUser();
  $id = (int)inp('id', 0);
  db()->beginTransaction();
  $st = db()->prepare('SELECT * FROM attendance WHERE id = ? AND employee_id = ?');
  $st->execute([$id, (int)$u['id']]);
  $a = $st->fetch();
  if (!$a || !preg_match('/TOO_LONG|NO_CLOCK_OUT/', (string)$a['flags']))
    out(['ok' => false, 'error' => 'Ca này không còn cần báo giờ về nữa.'], 404);
  if (!preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', (string)inp('time', '')))
    out(['ok' => false, 'error' => 'Giờ về chưa đúng dạng giờ:phút.'], 400);
  $vao = (int)$a['clock_in_at'];
  $ra  = strtotime(date('Y-m-d', $vao) . ' ' . inp('time'));
  if ($ra <= $vao) $ra += 86400;                       // ca tối về sau nửa đêm
  if ($ra - $vao > SH_MAX_SHIFT_HOURS * 3600)
    out(['ok' => false, 'error' => 'Giờ về này làm ca dài hơn ' . SH_MAX_SHIFT_HOURS . ' tiếng — xem lại giúp.'], 400);
  db()->prepare('UPDATE attendance SET out_claim = ? WHERE id = ?')->execute([$ra, $id]);
  shAudit((int)$u['id'], 'forgot_claim', "#$id báo về " . date('d/m H:i', $ra));
  db()->commit();
  out(['ok' => true, 'claim' => date('H:i', $ra)]);
}

/* Quản lý duyệt giờ về nhân viên báo: thành giờ ra thật, gỡ cờ, để lại vết. */
case 'forgot_approve': {
  $u  = shRequireManager();
  $id = (int)inp('id', 0);
  db()->beginTransaction();
  $st = db()->prepare('SELECT * FROM attendance WHERE id = ?');
  $st->execute([$id]);
  $a = $st->fetch();
  if (!$a || $a['out_claim'] === null) out(['ok' => false, 'error' => 'Ca này chưa có giờ về nào được báo.'], 404);
  $vao = (int)$a['clock_in_at']; $ra = (int)$a['out_claim']; $now = time();
  if ($ra <= $vao || $ra - $vao > SH_MAX_SHIFT_HOURS * 3600)
    out(['ok' => false, 'error' => 'Giờ về được báo không hợp lý — bấm "sửa" để điền tay.'], 400);
  if ($t = shCaTrungGio((int)$a['employee_id'], $vao, $ra, $id))
    out(['ok' => false, 'error' => 'Giờ này đè lên ca ' . shChuCa($t) . ' của chính người đó — tính là trả hai lần. Bấm "sửa" để xem lại.'], 409);
  db()->prepare('INSERT INTO attendance_edits (attendance_id, requested_by, field, old_value, new_value, reason,
                                               status, decided_by, decided_at, created_at)
                 VALUES (?,?,?,?,?,?,?,?,?,?)')
      ->execute([$id, (int)$a['employee_id'], 'clock_out_at', $a['clock_out_at'] !== null ? (int)$a['clock_out_at'] : null,
                 $ra, 'quên chấm ra — nhân viên báo giờ về', 'approved', (int)$u['id'], $now, $now]);
  db()->prepare('UPDATE attendance SET clock_out_at = ?, out_claim = NULL WHERE id = ?')->execute([$ra, $id]);
  shAddFlag($id, 'EDITED');
  shDelFlag($id, 'NO_CLOCK_OUT');
  shDelFlag($id, 'TOO_LONG');
  shDelFlag($id, 'OUT_LATE');
  shAudit((int)$u['id'], 'forgot_approve', "#$id nv{$a['employee_id']} " . date('d/m H:i', $vao) . '→' . date('H:i', $ra));
  db()->commit();
  out(['ok' => true]);
}

/* Lỗi JavaScript trên máy người dùng (trắng trang, bấm không ăn…) — ghi
   chung nhật ký với lỗi máy chủ để chủ thấy mà báo. Phải đăng nhập mới ghi
   được, và nhật ký quá 1 MB thì thôi — không cho ai làm đầy ổ đĩa. */
case 'client_error': {
  $u = shRequireUser();
  if ((int)@filesize(shLoiFile()) < (1 << 20)) {
    $cat = function ($v, $n) { return mb_substr(preg_replace('/\s+/u', ' ', (string)$v), 0, $n); };
    shGhiLoi('JS: ' . $cat(inp('msg', ''), 300) . ' @ ' . $cat(basename((string)inp('src', '')), 60) . ':' . (int)inp('line', 0)
             . ' · ' . $u['name'] . ' · ' . $cat($_SERVER['HTTP_USER_AGENT'] ?? '', 90));
  }
  out(['ok' => true]);
}

/* Bảng công của chính mình trong một tháng. Nhân viên tự đối chiếu được,
   đỡ phải hỏi "tháng này em bao nhiêu công". */
case 'my_timesheet': {
  $u     = shRequireUser();
  $month = preg_match('/^\d{4}-(0[1-9]|1[0-2])$/', (string)inp('month', ''))
         ? (string)inp('month') : date('Y-m');

  $st = db()->prepare('SELECT id, work_date, clock_in_at, clock_out_at, flags, note
                         FROM attendance
                        WHERE employee_id = ? AND work_date LIKE ?
                        ORDER BY clock_in_at');
  $st->execute([(int)$u['id'], $month . '-%']);

  $rows = []; $total = 0.0;
  foreach ($st->fetchAll() as $r) {
    $h = $r['clock_out_at'] !== null ? shHours($r) : 0.0;
    $total += $h;
    $rows[] = [
      'id'       => (int)$r['id'],
      'date'     => $r['work_date'],
      'in'       => date('H:i', (int)$r['clock_in_at']),
      'out'      => $r['clock_out_at'] !== null ? date('H:i', (int)$r['clock_out_at']) : null,
      'hours'    => $h,
      'flags'    => array_values(array_filter(explode(',', (string)$r['flags']))),
      'note'     => $r['note'],
    ];
  }
  out(['ok' => true, 'month' => $month, 'rows' => $rows, 'total_hours' => round($total, 2)]);
}

/* ===== quản lý ===== */

/* Màn hình đầu tiên quản lý mở mỗi sáng: ai đang trong ca, ai đã về,
   ca nào có cờ đỏ cần ngó. */
case 'today': {
  $u = shRequireManager();
  $date = preg_match('/^\d{4}-\d{2}-\d{2}$/', (string)inp('date', ''))
        ? (string)inp('date') : shToday();
  $now  = time();

  $st = db()->prepare('SELECT a.*, e.name, d.name AS dept
                         FROM attendance a
                         JOIN employees e ON e.id = a.employee_id
                    LEFT JOIN departments d ON d.id = a.department_id
                        WHERE a.work_date = ?
                        ORDER BY a.clock_in_at');
  $st->execute([$date]);

  $rows = [];
  foreach ($st->fetchAll() as $r) {
    $rows[] = [
      'id'          => (int)$r['id'],
      'employee_id' => (int)$r['employee_id'],
      'employee'    => $r['name'],
      'department'=> $r['dept'],
      'in'        => date('H:i', (int)$r['clock_in_at']),
      'out'       => $r['clock_out_at'] !== null ? date('H:i', (int)$r['clock_out_at']) : null,
      'in_shift'  => $r['clock_out_at'] === null,
      'hours'     => shHours($r, $now),
      'in_dist_m' => $r['in_dist_m'] !== null ? (int)$r['in_dist_m'] : null,
      'has_photo' => (bool)$r['in_photo'],
      'flags'     => array_values(array_filter(explode(',', (string)$r['flags']))),
    ];
  }
  /* Ca những ngày trước còn treo cờ cần sửa (quên chấm ra, dài bất thường).
     Trước đây màn Hôm nay chỉ đếm cờ của đúng hôm nay — ca quên chấm ra
     tối qua trôi mất, tới lúc làm lương mới lòi ra. */
  $st = db()->prepare("SELECT a.id, a.employee_id, e.name, a.work_date, a.clock_in_at, a.clock_out_at, a.flags, a.out_claim
                         FROM attendance a JOIN employees e ON e.id = a.employee_id
                        WHERE a.work_date >= ?
                          AND ((a.work_date < ? AND (a.flags LIKE '%TOO_LONG%' OR a.flags LIKE '%NO_CLOCK_OUT%'))
                               OR (a.work_date <= ? AND a.flags LIKE '%OUT_LATE%'))
                        ORDER BY a.clock_in_at DESC LIMIT 20");
  $st->execute([shAddDays($date, -62), $date, $date]);
  $xem = [];
  foreach ($st->fetchAll() as $r)
    $xem[] = ['id' => (int)$r['id'], 'employee_id' => (int)$r['employee_id'], 'employee' => $r['name'],
              'date' => $r['work_date'], 'in' => date('H:i', (int)$r['clock_in_at']),
              'out' => $r['clock_out_at'] !== null ? date('H:i', (int)$r['clock_out_at']) : null,
              'hours' => round(max(0, (int)$r['clock_out_at'] - (int)$r['clock_in_at']) / 3600, 1),
              'kind' => shLoaiCo((string)$r['flags']),
              /* Nhân viên đã tự báo giờ về → quản lý duyệt một chạm. */
              'claim' => $r['out_claim'] !== null ? date('H:i', (int)$r['out_claim']) : null,
              'claim_hours' => $r['out_claim'] !== null ? round(((int)$r['out_claim'] - (int)$r['clock_in_at']) / 3600, 2) : null];
  out(['ok' => true, 'date' => $date, 'rows' => $rows, 'review' => $xem, 'loi_moi' => shLoiMoi((int)$u['id']),
       'sotay_hoi' => (int)db()->query("SELECT COUNT(*) FROM handbook_asks WHERE status = 'pending'")->fetchColumn(),
       'bh_sap_het' => shBaoHanhSapHet(),
       'ngoai_luong' => ['sp' => (int)db()->query('SELECT COUNT(*) FROM side_products WHERE active = 1')->fetchColumn(),
                         'n'  => (function ($d) { $st = db()->prepare('SELECT COUNT(*) FROM side_jobs WHERE work_date = ?'); $st->execute([$d]); return (int)$st->fetchColumn(); })($date)]]);
}

/* Bảng công cả quán trong tháng, gom theo người — số để trả lương.

   Cột flagged chỉ đếm cờ CẦN LÀM GÌ ĐÓ. Cờ EDITED nghĩa là quản lý đã sửa
   xong rồi; đếm nó vào ô cảnh báo thì con số không bao giờ về 0, mà một
   cảnh báo không bao giờ tắt là một cảnh báo không ai còn nhìn. */
case 'timesheet': {
  shRequireManager();
  $month = preg_match('/^\d{4}-(0[1-9]|1[0-2])$/', (string)inp('month', ''))
         ? (string)inp('month') : date('Y-m');

  /* Người đã nghỉ (tắt / đã xoá khỏi danh sách) mà tháng này còn ca thì VẪN
     hiện: xoá tài khoản giữa tháng không có nghĩa là hết nợ lương. Trước đây
     họ biến khỏi bảng công lẫn bảng lương ngay lúc bấm xoá. */
  $st = db()->prepare("SELECT e.id, e.name, e.active,
                              COUNT(a.id) AS shifts,
                              COALESCE(SUM(a.clock_out_at - a.clock_in_at), 0) AS secs,
                              SUM(CASE WHEN replace(replace(a.flags, 'EDITED', ''), ',', '') <> ''
                                       THEN 1 ELSE 0 END) AS flagged
                         FROM employees e
                    LEFT JOIN attendance a
                           ON a.employee_id = e.id
                          AND a.work_date LIKE ?
                          AND a.clock_out_at IS NOT NULL
                        WHERE e.role <> 'counter'
                        GROUP BY e.id
                       HAVING e.active = 1 OR COUNT(a.id) > 0
                        ORDER BY e.active DESC, e.name");
  $st->execute([$month . '-%']);

  /* Bộ phận CHÍNH của mỗi người = bộ phận xếp đầu trong danh sách bộ phận
     họ làm được. Một người có thể làm cả gym lẫn đóng hàng, nhưng trong
     bảng thì chỉ được nằm ở một thẻ — để hai chỗ thì cộng tổng nhóm lại
     là đếm giờ của họ hai lần, và tổng của các nhóm không bằng tổng quán. */
  $chinh = [];
  $q = db()->query('SELECT ed.employee_id, d.id, d.name, d.color, d.sort
                      FROM employee_departments ed
                      JOIN departments d ON d.id = ed.department_id
                     ORDER BY d.sort, d.name');
  foreach ($q->fetchAll() as $r) {
    $e = (int)$r['employee_id'];
    if (!isset($chinh[$e])) $chinh[$e] = $r;
  }

  $rows = []; $nhom = [];
  foreach ($st->fetchAll() as $r) {
    $eid = (int)$r['id'];
    $bp  = $chinh[$eid] ?? null;
    /* Người chưa gán bộ phận nào vẫn phải hiện ra, không thì họ biến mất
       khỏi bảng công mà không ai để ý. Gom vào một thẻ riêng cuối bảng. */
    $bpId = $bp ? (int)$bp['id'] : 0;

    $dong = [
      'employee_id' => $eid,
      'name'        => $r['name'],
      'shifts'      => (int)$r['shifts'],
      'hours'       => round((int)$r['secs'] / 3600, 2),
      'flagged'     => (int)$r['flagged'],
      'department'  => $bp ? $bp['name'] : null,
      'nghi'        => (int)$r['active'] ? 0 : 1,
    ];
    $rows[] = $dong;

    if (!isset($nhom[$bpId]))
      $nhom[$bpId] = [
        'id'    => $bpId,
        'name'  => $bp ? $bp['name'] : 'Chưa xếp bộ phận',
        'color' => $bp ? $bp['color'] : null,
        'sort'  => $bp ? (int)$bp['sort'] : 9999,
        'rows'  => [], 'hours' => 0.0, 'shifts' => 0, 'flagged' => 0,
      ];
    $g = &$nhom[$bpId];
    $g['rows'][]  = $dong;
    $g['hours']  += $dong['hours'];
    $g['shifts'] += $dong['shifts'];
    $g['flagged']+= $dong['flagged'];
    unset($g);
  }

  uasort($nhom, function ($a, $b) {
    return $a['sort'] === $b['sort'] ? strcmp($a['name'], $b['name']) : $a['sort'] - $b['sort'];
  });
  foreach ($nhom as &$g) $g['hours'] = round($g['hours'], 2);
  unset($g);

  out(['ok' => true, 'month' => $month, 'rows' => $rows,
       'groups' => array_values($nhom)]);
}

/* ===== đăng ký ca rảnh ===== */

/* Nhân viên mở ra thấy lưới 7 ngày × các ca, tick vào buổi mình rảnh.
   Mặc định là tuần sau, vì đăng ký cho tuần đang chạy thì muộn rồi. */
case 'availability_get': {
  $u    = shRequireUser();
  $week = shWeekStart((string)inp('week', ''));

  $st = db()->prepare('SELECT work_date, shift_id, department_id FROM availability
                        WHERE employee_id = ? AND work_date BETWEEN ? AND ?');
  $st->execute([(int)$u['id'], $week, shAddDays($week, 6)]);

  /* Khoá 3 phần: ngày|ca|bộ phận. Bộ phận 0 = bên nào cũng được, dùng cho
     người chỉ làm một bên (khỏi hỏi) và cho dữ liệu đăng ký từ trước. */
  $daRanh = [];
  foreach ($st->fetchAll() as $r)
    $daRanh[] = $r['work_date'] . '|' . $r['shift_id'] . '|' . (int)$r['department_id'];

  /* Lịch đã chốt của tuần đó, để nhân viên thấy luôn mình được xếp ca nào
     chứ không phải đi hỏi. */
  $st = db()->prepare("SELECT a.work_date, a.shift_id, d.name AS dept
                         FROM assignments a
                         JOIN departments d ON d.id = a.department_id
                        WHERE a.employee_id = ? AND a.status = 'published'
                          AND a.work_date BETWEEN ? AND ?");
  $st->execute([(int)$u['id'], $week, shAddDays($week, 6)]);

  $daXep = [];
  foreach ($st->fetchAll() as $r) $daXep[$r['work_date'] . '|' . $r['shift_id']] = $r['dept'];

  /* Bộ phận người này làm được. Đúng một bên thì giao diện không hỏi gì cả,
     vẫn một nút mỗi buổi như cũ. */
  $st = db()->prepare('SELECT COUNT(*) FROM employee_departments WHERE employee_id = ?');
  $st->execute([(int)$u['id']]);
  $soBp = (int)$st->fetchColumn();

  /* Đăng ký từ bản cũ không ghi bộ phận (lưu 0 = bên nào cũng được). Với
     người làm nhiều bên, giao diện mới chỉ có nút theo từng bên, nên những
     dòng 0 đó không nút nào sáng lên — bảng đếm ghi "6 buổi đã chọn" mà
     nhìn xuống không thấy buổi nào. Trải chúng ra thành từng bên, đúng
     nghĩa "bên nào cũng nhận" mà nó vẫn mang. Chỉ làm với tuần chưa chốt:
     tuần đã chốt là chuyện đã qua, không viết lại. */
  if ($soBp > 1 && !shWeekLocked($week)) {
    $co0 = false;
    foreach ($daRanh as $k) if (substr($k, -2) === '|0') { $co0 = true; break; }
    if ($co0) {
      $dsBp = shDeptsOf((int)$u['id']);
      db()->beginTransaction();
      try{
        $xoa = db()->prepare('DELETE FROM availability
                               WHERE employee_id = ? AND work_date BETWEEN ? AND ?
                                 AND department_id = 0');
        $them = db()->prepare('INSERT OR IGNORE INTO availability
                                 (employee_id, work_date, shift_id, department_id, created_at)
                               VALUES (?,?,?,?,?)');
        $now = time();
        foreach ($daRanh as $k) {
          $p = explode('|', $k);
          if ((int)$p[2] !== 0) continue;
          foreach ($dsBp as $bp) $them->execute([(int)$u['id'], $p[0], (int)$p[1], (int)$bp['id'], $now]);
        }
        $xoa->execute([(int)$u['id'], $week, shAddDays($week, 6)]);
        db()->commit();
      }catch(Throwable $e){ db()->rollBack(); throw $e; }

      $st = db()->prepare('SELECT work_date, shift_id, department_id FROM availability
                            WHERE employee_id = ? AND work_date BETWEEN ? AND ?');
      $st->execute([(int)$u['id'], $week, shAddDays($week, 6)]);
      $daRanh = [];
      foreach ($st->fetchAll() as $r)
        $daRanh[] = $r['work_date'] . '|' . $r['shift_id'] . '|' . (int)$r['department_id'];
    }
  }

  $st = db()->prepare('SELECT submitted_at FROM availability_submits
                        WHERE employee_id = ? AND week_start = ?');
  $st->execute([(int)$u['id'], $week]);
  $daGui = $st->fetchColumn();

  out([
    'ok'     => true,
    'week'   => $week,
    'days'   => shWeekDays($week),
    'shifts' => db()->query('SELECT * FROM shifts WHERE active = 1 ORDER BY sort')->fetchAll(),
    'chosen' => $daRanh,
    'assigned' => $daXep,
    'locked' => shWeekLocked($week),
    'submitted_at' => $daGui === false ? null : (int)$daGui,
    /* Chỉ đưa danh sách bộ phận khi người này làm được từ hai bên trở lên.
       Một bên mà vẫn bắt chọn thì chỉ tổ thêm một cú bấm vô nghĩa. */
    'departments'  => $soBp > 1 ? shDeptsOf((int)$u['id']) : [],
    /* Tuần sau là tuần "đáng đăng ký" — mở app ra thấy đúng nó thì đỡ phải
       bấm mũi tên, nên giao diện cần biết mình đang ở tuần nào. */
    'is_next_week' => $week === shWeekStart(''),
  ]);
}

/* Lưu cả tuần một lần: xoá sạch tuần đó rồi ghi lại. Danh sách chỉ mươi
   dòng nên làm vậy gọn hơn là dò xem cái nào thêm cái nào bớt. */
case 'availability_save': {
  $u    = shRequireUser();
  $week = shWeekStart((string)inp('week', ''));

  if (shWeekLocked($week))
    out(['ok' => false, 'error' => 'Tuần này đã chốt lịch rồi, không đổi được nữa. Nhắn quản lý nếu cần đổi ca.'], 409);

  $chon = is_array(inp('chosen')) ? inp('chosen') : [];
  $het  = shAddDays($week, 6);

  db()->beginTransaction();
  try{
    db()->prepare('DELETE FROM availability WHERE employee_id = ? AND work_date BETWEEN ? AND ?')
        ->execute([(int)$u['id'], $week, $het]);

    $ins = db()->prepare('INSERT OR IGNORE INTO availability
                            (employee_id, work_date, shift_id, department_id, created_at)
                          VALUES (?,?,?,?,?)');
    $now = time();
    foreach ($chon as $ô) {
      $p = explode('|', (string)$ô);
      /* Bản cũ gửi "ngày|ca", bản mới gửi "ngày|ca|bộ phận". Nhận cả hai:
         app trên máy nhân viên có thể còn là bản cũ trong bộ nhớ đệm. */
      if (count($p) !== 2 && count($p) !== 3) continue;
      /* Chỉ nhận ngày nằm trong đúng tuần đang lưu — không thì người ta
         gửi thẳng ngày bất kỳ lên và đăng ký hộ cả tháng. */
      if ($p[0] < $week || $p[0] > $het) continue;
      $bp = count($p) === 3 ? (int)$p[2] : 0;
      /* Và chỉ nhận bộ phận người này làm được — không thì đăng ký rảnh
         bên mình không làm, rồi máy xếp giúp lại xếp trúng vào đó. */
      if ($bp > 0 && !shCoBoPhan((int)$u['id'], $bp)) continue;
      $ins->execute([(int)$u['id'], $p[0], (int)$p[1], $bp, $now]);
    }
    db()->commit();
  }catch(Throwable $e){
    db()->rollBack();
    throw $e;
  }

  /* Sửa lại sau khi đã xác nhận thì coi như rút lại xác nhận — quản lý phải
     thấy là người này còn đang đổi ý, chứ không tưởng đã chốt. Trừ khi
     chính lệnh này là lệnh xác nhận. */
  if (inp('submit')) {
    db()->prepare('INSERT INTO availability_submits (employee_id, week_start, submitted_at)
                   VALUES (?,?,?)
                   ON CONFLICT(employee_id, week_start)
                   DO UPDATE SET submitted_at = excluded.submitted_at')
        ->execute([(int)$u['id'], $week, time()]);
    shAudit((int)$u['id'], 'availability_submit', $week . ' · ' . count($chon) . ' buổi');
  } else {
    db()->prepare('DELETE FROM availability_submits WHERE employee_id = ? AND week_start = ?')
        ->execute([(int)$u['id'], $week]);
  }

  out(['ok' => true, 'count' => count($chon), 'submitted' => (bool)inp('submit')]);
}

/* Quản lý nhìn xem tuần đó ai đã chốt đăng ký, ai còn im lặng — để biết
   phải đi nhắc ai trước khi ngồi xếp ca. */
case 'availability_status': {
  shRequireManager();
  $week = shWeekStart((string)inp('week', ''));

  $st = db()->prepare("SELECT e.id, e.name,
                              s.submitted_at,
                              (SELECT COUNT(*) FROM availability v
                                WHERE v.employee_id = e.id
                                  AND v.work_date BETWEEN ? AND ?) AS buoi
                         FROM employees e
                    LEFT JOIN availability_submits s
                           ON s.employee_id = e.id AND s.week_start = ?
                        WHERE e.active = 1 AND e.role <> 'counter'
                          AND (e.role <> 'owner' OR s.submitted_at IS NOT NULL)
                        ORDER BY e.name");
  $st->execute([$week, shAddDays($week, 6), $week]);

  $rows = [];
  foreach ($st->fetchAll() as $r) {
    $rows[] = [
      'id'    => (int)$r['id'],
      'name'  => $r['name'],
      'buoi'  => (int)$r['buoi'],
      'submitted_at' => $r['submitted_at'] !== null ? (int)$r['submitted_at'] : null,
    ];
  }
  out(['ok' => true, 'week' => $week, 'rows' => $rows]);
}

/* ===== xếp ca (quản lý) ===== */

/* Lưới cả tuần: mỗi ô là một ngày × ca × bộ phận, kèm ai đã xếp và ai rảnh.
   Đây là màn hình để nhìn ra chỗ thủng, nên mọi thứ cần thấy đều nằm sẵn
   trong một lần gọi, không bắt bấm vào từng ô mới biết. */
case 'schedule': {
  shRequireManager();
  out(array_merge(['ok' => true], shScheduleData(shWeekStart((string)inp('week', '')))));
}

/* Thêm hoặc bớt một người khỏi một ô. */
case 'assign': {
  $u    = shRequireManager();
  $date = (string)inp('date', '');
  $sid  = (int)inp('shift_id', 0);
  $did  = (int)inp('department_id', 0);
  $eid  = (int)inp('employee_id', 0);

  if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $date) || !$sid || !$did || !$eid)
    out(['ok' => false, 'error' => 'Thiếu thông tin ô lịch.'], 400);

  if (inp('remove')) {
    db()->prepare('DELETE FROM assignments
                    WHERE work_date = ? AND shift_id = ? AND department_id = ? AND employee_id = ?')
        ->execute([$date, $sid, $did, $eid]);
    out(['ok' => true, 'removed' => true]);
  }

  /* Một người không thể đứng hai bộ phận cùng một ca. Chặn ở đây chứ đừng
     tin vào giao diện — lịch xếp sai kiểu này chỉ lộ ra vào đúng hôm đó. */
  $st = db()->prepare('SELECT d.name FROM assignments a
                         JOIN departments d ON d.id = a.department_id
                        WHERE a.work_date = ? AND a.shift_id = ? AND a.employee_id = ?
                          AND a.department_id <> ?');
  $st->execute([$date, $sid, $eid, $did]);
  if ($trung = $st->fetchColumn())
    out(['ok' => false, 'error' => 'Người này đã được xếp ca đó ở bộ phận ' . $trung . '.'], 409);

  /* Tuần đã chốt rồi mà xếp thêm người (đổi ca gấp vì có người nghỉ ốm) thì
     bản ghi mới phải chốt luôn. Để nó ở trạng thái nháp thì đúng người vừa
     được xếp lại là người duy nhất không nhìn thấy ca của mình. */
  $trangThai = shWeekLocked(shWeekStart($date)) ? 'published' : 'draft';

  db()->prepare('INSERT OR IGNORE INTO assignments
      (work_date, shift_id, department_id, employee_id, status, created_at)
      VALUES (?,?,?,?,?,?)')
    ->execute([$date, $sid, $did, $eid, $trangThai, time()]);

  shAudit((int)$u['id'], 'assign', "$date ca$sid bp$did nv$eid ($trangThai)");
  out(['ok' => true, 'status' => $trangThai]);
}

/* Xếp giúp những ô còn thiếu, theo giới hạn số buổi mỗi người mỗi tuần
   (chỉnh ở màn Xếp ca, mặc định 3–4):
   1) trước hết lo cho AI CŨNG ĐỦ tối thiểu — người rảnh ít được ưu tiên, và
      máy được quyền dời người rảnh nhiều sang ô khác để nhường chỗ;
   2) rồi mới lấp phần còn lại, không ai quá tối đa; ai ít ca hơn, tuần trước
      làm ít hơn, tháng này ít hơn thì được thêm trước — tự xoay vòng 3 / 4.
   Ô quản lý đã xếp tay thì giữ nguyên (trừ khi bấm "Xoá & xếp lại"). */
case 'assign_auto': {
  $u    = shRequireManager();
  $week = shWeekStart((string)inp('week', ''));
  $het  = shAddDays($week, 6);

  if (shWeekLocked($week))
    out(['ok' => false, 'error' => 'Tuần này đã chốt rồi.'], 409);

  if ($het < shToday())
    out(['ok' => false, 'error' => 'Tuần này đã qua rồi — chọn tuần này hoặc tuần sau.'], 409);

  db()->beginTransaction();
  /* "Xoá & xếp lại": bỏ ca của tuần rồi xếp từ đầu — CHỈ những ca chưa bắt
     đầu. Ca đã qua là lịch sử: xoá đi rồi xếp người khác vào thì người đó
     thành "vắng ca", mất chuyên cần vì một buổi không ai bảo họ đi. */
  $xoa = inp('reset', 0) ? shXoaCaChuaToi($week, $het) : 0;

  /* Dựng lại bức tranh hiện tại bằng chính hàm mà lệnh schedule dùng, để
     hai bên không bao giờ hiểu khác nhau về "ô này còn thiếu mấy người". */
  $luoi = shScheduleData($week);
  [$toiThieu, $toiDa] = shGioiHanCa();
  $truoc = []; $thang = []; $ten = []; $ranhSo = [];
  foreach ($luoi['counts']['rows'] as $r) {
    $truoc[$r['id']] = $r['prev']; $thang[$r['id']] = $r['month'];
    $ten[$r['id']] = $r['name'];   $ranhSo[$r['id']] = $r['free'];
  }

  /* Số ca mỗi người đang có, và ai đã đứng buổi nào (mọi bộ phận). */
  $soCa = []; $banRoi = [];
  foreach ($luoi['slots'] as $s)
    foreach ($s['assigned'] as $ng) {
      $soCa[$ng['id']] = ($soCa[$ng['id']] ?? 0) + 1;
      $banRoi[$ng['id'] . '|' . $s['date'] . '|' . $s['shift_id']] = true;
    }

  /* Bài toán luồng: nguồn → người → (người, buổi) [1 chỗ, không đứng hai
     bộ phận cùng buổi] → ô [còn thiếu mấy người] → đích.
     Mỗi lần "tăng luồng" cho một người là thêm cho họ đúng 1 ca; đường tăng
     được phép đi lùi, tức là đổi chỗ người khác sang ô khác họ cũng rảnh —
     tổng ca của người bị đổi giữ nguyên. Nhờ vậy người rảnh ít không bị
     người rảnh nhiều "giành mất" ô duy nhất của mình. */
  $G = [];
  $noi = function ($a, $b, $c) use (&$G) {
    $G[$a][$b] = ($G[$a][$b] ?? 0) + $c;
    if (!isset($G[$b][$a])) $G[$b][$a] = 0;
  };
  $o = [];      /* khoá ô → slot */
  $nv = [];     /* id → true: những người có thể xếp */
  $moCa = shCaChuaToi();
  $thieu = array_filter($luoi['slots'], function ($s) use ($moCa) {
    return $s['min_staff'] > $s['filled'] && $moCa($s['date'], $s['shift_id']);
  });
  /* Ô ít người rảnh nối trước: đường tăng ưu tiên lấp chỗ khó trước. */
  usort($thieu, function ($a, $b) { return count($a['available']) <=> count($b['available']); });
  foreach ($thieu as $s) {
    $k = 's:' . $s['date'] . '|' . $s['shift_id'] . '|' . $s['department_id'];
    $o[$k] = $s;
    $noi($k, 'T', $s['min_staff'] - $s['filled']);
    foreach ($s['available'] as $ng) {
      $e = $ng['id'];
      /* Người đang đào tạo không đứng ca một mình (HĐ Điều 3) — máy không
         xếp họ lấp chỗ; quản lý tự thêm họ đi kèm người chính thức. */
      if (!empty($ng['dt'])) continue;
      if (isset($banRoi[$e . '|' . $s['date'] . '|' . $s['shift_id']])) continue;
      $x = 'x:' . $e . '|' . $s['date'] . '|' . $s['shift_id'];
      if (!isset($G['e:' . $e][$x])) $noi('e:' . $e, $x, 1);
      $noi($x, $k, 1);
      $nv[$e] = true;
    }
  }

  $tang = function (string $tu) use (&$G) {
    $tr = [$tu => null]; $q = [$tu];
    for ($i = 0; $i < count($q) && !array_key_exists('T', $tr); $i++)
      foreach ($G[$q[$i]] ?? [] as $v => $c)
        if ($c > 0 && !array_key_exists($v, $tr)) { $tr[$v] = $q[$i]; $q[] = $v; }
    if (!array_key_exists('T', $tr)) return false;
    for ($v = 'T'; $tr[$v] !== null; $v = $tr[$v]) { $G[$tr[$v]][$v]--; $G[$v][$tr[$v]]++; }
    return true;
  };

  /* Mỗi vòng thêm 1 ca cho người đứng đầu hàng: ít ca nhất → rảnh ít nhất
     → tuần trước làm ít hơn → tháng này ít hơn. Người hết đường thì thôi. */
  $chay = function (int $tran) use (&$soCa, $nv, $ranhSo, $truoc, $thang, $ten, $tang) {
    $bi = [];
    while (true) {
      $ds = [];
      foreach ($nv as $e => $_)
        if (!isset($bi[$e]) && (!$tran || ($soCa[$e] ?? 0) < $tran)) $ds[] = $e;
      if (!$ds) return;
      usort($ds, function ($a, $b) use (&$soCa, $ranhSo, $truoc, $thang, $ten) {
        return [$soCa[$a] ?? 0, $ranhSo[$a] ?? 0, $truoc[$a] ?? 0, $thang[$a] ?? 0, $ten[$a] ?? '']
           <=> [$soCa[$b] ?? 0, $ranhSo[$b] ?? 0, $truoc[$b] ?? 0, $thang[$b] ?? 0, $ten[$b] ?? ''];
      });
      $e = $ds[0];
      if ($tang('e:' . $e)) $soCa[$e] = ($soCa[$e] ?? 0) + 1;
      else $bi[$e] = true;
    }
  };
  if ($toiThieu) $chay($toiThieu);   /* 1) ai cũng đủ tối thiểu trước */
  $chay($toiDa);                     /* 2) rồi mới lấp phần còn lại, không quá tối đa */

  /* Đọc kết quả: cạnh (người, buổi) → ô đã dùng hết = xếp người đó vào ô. */
  $ins = db()->prepare('INSERT OR IGNORE INTO assignments
      (work_date, shift_id, department_id, employee_id, status, created_at)
      VALUES (?,?,?,?,?,?)');
  $now = time(); $them = 0; $daLap = [];
  foreach ($G as $a => $ke) {
    if (strncmp($a, 'x:', 2) !== 0) continue;
    $e = (int)substr($a, 2);
    foreach ($ke as $k => $c)
      if (isset($o[$k]) && $c === 0) {
        $s = $o[$k];
        $ins->execute([$s['date'], $s['shift_id'], $s['department_id'], $e, 'draft', $now]);
        $daLap[$k] = ($daLap[$k] ?? 0) + 1;
        $them++;
      }
  }
  db()->commit();

  $khongDu = [];
  foreach ($o as $k => $s) {
    $con = $s['min_staff'] - $s['filled'] - ($daLap[$k] ?? 0);
    if ($con > 0) $khongDu[] = ['date' => $s['date'], 'shift_id' => $s['shift_id'],
                                'department_id' => $s['department_id'], 'thieu' => $con,
                                'ly_do' => count($s['available']) ? 'du_buoi' : 'khong_ranh'];
  }

  /* Ai vẫn dưới tối thiểu (đăng ký rảnh ít quá, hoặc ô trùng hết) — nói ra. */
  $chuaDu = [];
  if ($toiThieu)
    foreach ($luoi['counts']['rows'] as $r)
      if (!$r['dt'] && $r['free'] > 0 && ($soCa[$r['id']] ?? 0) < $toiThieu)
        $chuaDu[] = ['name' => $r['name'], 'week' => $soCa[$r['id']] ?? 0, 'free' => $r['free']];

  shAudit((int)$u['id'], 'assign_auto', ($xoa ? "xoá $xoa, " : '') . "thêm $them, còn thiếu " . count($khongDu));
  out(['ok' => true, 'added' => $them, 'removed' => $xoa, 'short' => $khongDu, 'under' => $chuaDu]);
}

/* Xoá các ca CHƯA TỚI của một tuần đang mở (chưa chốt). */
case 'assign_clear': {
  $u    = shRequireManager();
  $week = shWeekStart((string)inp('week', ''));
  if (shWeekLocked($week))
    out(['ok' => false, 'error' => 'Tuần này đã chốt rồi.'], 409);
  $het = shAddDays($week, 6);
  if ($het < shToday())
    out(['ok' => false, 'error' => 'Tuần này đã qua rồi — lịch cũ giữ lại để đối chiếu công.'], 409);
  db()->beginTransaction();
  $xoa = shXoaCaChuaToi($week, $het);
  db()->commit();
  shAudit((int)$u['id'], 'assign_clear', $week . ' · ' . $xoa);
  out(['ok' => true, 'removed' => $xoa]);
}

/* Giới hạn số buổi mỗi người mỗi tuần. */
case 'sched_limits_save': {
  $u   = shRequireManager();
  $min = max(0, min(14, (int)inp('min', 0)));
  $max = max(0, min(14, (int)inp('max', 0)));
  if ($max && $min > $max) out(['ok' => false, 'error' => 'Tối thiểu không được lớn hơn tối đa.'], 400);
  shSetSetting('sched_min', (string)$min);
  shSetSetting('sched_max', (string)$max);
  shAudit((int)$u['id'], 'sched_limits_save', "$min-$max");
  out(['ok' => true]);
}

/* Chốt lịch: từ lúc này nhân viên thấy được, và không ai sửa đăng ký rảnh
   của tuần đó nữa. */
case 'schedule_publish': {
  $u    = shRequireManager();
  $week = shWeekStart((string)inp('week', ''));

  $n = db()->prepare("UPDATE assignments SET status = 'published'
                       WHERE work_date BETWEEN ? AND ? AND status = 'draft'");
  $n->execute([$week, shAddDays($week, 6)]);

  shSetSetting('published_' . $week, '1');
  shAudit((int)$u['id'], 'schedule_publish', $week);
  out(['ok' => true, 'count' => $n->rowCount()]);
}

case 'schedule_unpublish': {
  $u    = shRequireManager();
  $week = shWeekStart((string)inp('week', ''));
  shSetSetting('published_' . $week, '');
  shAudit((int)$u['id'], 'schedule_unpublish', $week);
  out(['ok' => true]);
}

/* Đặt số người tối thiểu cho một ô. '*' ở chỗ ngày nghĩa là áp cho mọi ngày. */
case 'slot_req_save': {
  $u   = shRequireManager();
  $sid = (int)inp('shift_id', 0);
  $did = (int)inp('department_id', 0);
  $min = max(0, min(20, (int)inp('min_staff', 1)));
  $date = (string)inp('date', '*');
  if (!$sid || !$did) out(['ok' => false, 'error' => 'Thiếu ca hoặc bộ phận.'], 400);
  if ($date !== '*' && !preg_match('/^\d{4}-\d{2}-\d{2}$/', $date))
    out(['ok' => false, 'error' => 'Ngày không hợp lệ.'], 400);

  db()->prepare('INSERT INTO slot_requirements (work_date, shift_id, department_id, min_staff)
                 VALUES (?,?,?,?)
                 ON CONFLICT(work_date, shift_id, department_id)
                 DO UPDATE SET min_staff = excluded.min_staff')
      ->execute([$date, $sid, $did, $min]);

  shAudit((int)$u['id'], 'slot_req_save', "$date ca$sid bp$did = $min");
  out(['ok' => true]);
}

/* Bảng công của MỘT người trong một tháng, mỗi ngày một dòng — đúng dạng
   bảng Google Sheet đang dùng: giờ vào, giờ ra, số giờ, ghi chú, tổng.

   Ngày trống vẫn trả về (dòng rỗng) để bảng đủ 30/31 dòng như bản giấy,
   nhìn phát biết ngay hôm nào nghỉ mà không phải dò theo ngày. */
case 'employee_timesheet': {
  $u = shRequireUser();

  $eid = inp('employee_id') !== null ? (int)inp('employee_id') : (int)$u['id'];
  /* Nhân viên chỉ xem được bảng của chính mình. */
  if ($eid !== (int)$u['id'] && !in_array($u['role'], ['manager','owner'], true))
    shFail('Chỉ quản lý mới xem được bảng công của người khác.', 403);

  $month = preg_match('/^\d{4}-(0[1-9]|1[0-2])$/', (string)inp('month', ''))
         ? (string)inp('month') : date('Y-m');

  $st = db()->prepare('SELECT id, name, rate FROM employees WHERE id = ?');
  $st->execute([$eid]);
  $emp = $st->fetch();
  if (!$emp) out(['ok' => false, 'error' => 'Không có nhân viên này.'], 404);

  $st = db()->prepare('SELECT * FROM attendance
                        WHERE employee_id = ? AND work_date LIKE ?
                        ORDER BY clock_in_at');
  $st->execute([$eid, $month . '-%']);

  /* Gom theo ngày: một ngày có thể chấm vào-ra nhiều lần (nghỉ trưa rồi
     quay lại). Bảng vẫn một dòng mỗi ngày như bản giấy — giờ vào lấy lần
     đầu, giờ ra lấy lần cuối, số giờ cộng dồn để không tính cả giờ nghỉ. */
  $theoNgay = [];
  foreach ($st->fetchAll() as $r) {
    $d = $r['work_date'];
    if (!isset($theoNgay[$d]))
      $theoNgay[$d] = ['in' => null, 'out' => null, 'secs' => 0, 'ca' => 0,
                       'flags' => [], 'notes' => [], 'ids' => [], 'dangMo' => false,
                       'list' => []];

    $o = &$theoNgay[$d];
    $o['ca']++;
    $o['ids'][] = (int)$r['id'];
    /* Từng ca một, chưa gộp — màn hình sửa công cần đúng ca nào giờ nào,
       chứ không phải cái tổng của cả ngày. */
    $o['list'][] = [
      'id'    => (int)$r['id'],
      'in'    => date('H:i', (int)$r['clock_in_at']),
      'out'   => $r['clock_out_at'] !== null ? date('H:i', (int)$r['clock_out_at']) : '',
      'note'  => (string)$r['note'],
      'department_id' => $r['department_id'] !== null ? (int)$r['department_id'] : 0,
      'flags' => array_values(array_filter(explode(',', (string)$r['flags']))),
    ];
    if ($o['in'] === null) $o['in'] = (int)$r['clock_in_at'];

    if ($r['clock_out_at'] !== null) {
      $o['out']   = (int)$r['clock_out_at'];
      $o['secs'] += (int)$r['clock_out_at'] - (int)$r['clock_in_at'];
    } else {
      $o['dangMo'] = true;
    }
    foreach (array_filter(explode(',', (string)$r['flags'])) as $f) $o['flags'][] = $f;
    if (trim((string)$r['note']) !== '') $o['notes'][] = trim((string)$r['note']);
    unset($o);
  }

  $soNgay = (int)date('t', strtotime($month . '-01'));
  $rows = []; $tongSecs = 0; $soNgayLam = 0;

  for ($i = 1; $i <= $soNgay; $i++) {
    $d = $month . '-' . str_pad((string)$i, 2, '0', STR_PAD_LEFT);
    $o = $theoNgay[$d] ?? null;
    $gio = $o ? round($o['secs'] / 3600, 2) : 0.0;
    /* Cộng bằng giây rồi mới đổi ra giờ. Làm tròn từng ngày rồi cộng thì
       sai số dồn lại — chỉ vài phút mỗi ngày nhưng cuối tháng lệch tiền,
       và người bị thiệt luôn là nhân viên. */
    if ($o) { $tongSecs += $o['secs']; $soNgayLam++; }

    $rows[] = [
      'day'    => $i,
      'date'   => $d,
      'in'     => $o && $o['in']  !== null ? date('H:i', $o['in'])  : null,
      'out'    => $o && $o['out'] !== null ? date('H:i', $o['out']) : null,
      'open'   => $o ? $o['dangMo'] : false,
      'hours'  => $gio,
      'shifts' => $o ? $o['ca'] : 0,
      'note'   => $o ? implode(' · ', $o['notes']) : '',
      'flags'  => $o ? array_values(array_unique($o['flags'])) : [],
      'ids'    => $o ? $o['ids'] : [],
      'list'   => $o ? $o['list'] : [],
    ];
  }

  $tongGio = $tongSecs / 3600;
  $laQuanLy = in_array($u['role'], ['manager','owner'], true);

  /* Giờ tách theo bộ phận, mỗi bên một hệ số. Người trực gym và cắt tóc thì
     hai việc đó không cùng giá, nhân tất cả bằng một hệ số là trả sai. */
  $secsBp = shGioTheoBoPhan($eid, $month);
  $tenBp  = [];
  foreach (db()->query('SELECT id, name, color, sort FROM departments ORDER BY sort, name')
                ->fetchAll() as $d) $tenBp[(int)$d['id']] = $d;

  $bangBp = []; $tienTong = 0.0; $duTien = false;
  $dsBp = shDeptsOf($eid);
  $thuTu = [];
  foreach ($dsBp as $d) $thuTu[(int)$d['id']] = true;
  foreach (array_keys($secsBp) as $id) $thuTu[$id] = true;   // cả bên có giờ mà không thuộc

  foreach (array_keys($thuTu) as $id) {
    $secs = isset($secsBp[$id]) ? $secsBp[$id] : 0;
    $gioBp = $secs / 3600;
    $he    = $laQuanLy ? shRate($eid, $id) : 0.0;
    if ($he > 0) { $tienTong += $gioBp * $he; $duTien = true; }
    /* Hệ số này của riêng bên đó, hay đang mượn hệ số chung? Giao diện cần
       phân biệt, không thì quản lý tưởng đã khai riêng cho từng bên rồi. */
    $st2 = db()->prepare('SELECT 1 FROM employee_rates
                           WHERE employee_id = ? AND department_id = ?');
    $st2->execute([$eid, $id]);
    $rieng = $id > 0 && $st2->fetchColumn() !== false;
    $bangBp[] = [
      'id'    => $id,
      'name'  => $id === 0 ? 'Chưa ghi bộ phận' : (isset($tenBp[$id]) ? $tenBp[$id]['name'] : 'Bộ phận đã xoá'),
      'color' => $id > 0 && isset($tenBp[$id]) ? $tenBp[$id]['color'] : null,
      'hours' => round($gioBp, 2),
      'rate'  => $he,
      'pay'   => $he > 0 ? round($gioBp * $he, 1) : null,
      'own'   => $rieng,
    ];
  }
  /* Bên có giờ lên trước, để nhìn phát thấy tháng này làm ở đâu là chính. */
  usort($bangBp, function ($a, $b) {
    if (($a['hours'] > 0) !== ($b['hours'] > 0)) return $a['hours'] > 0 ? -1 : 1;
    return $a['id'] - $b['id'];
  });

  out([
    'ok'       => true,
    /* Hệ số chỉ gửi cho quản lý. Nhân viên mở bảng công của mình là để xem
       GIỜ; đưa cả tiền vào đây thì một màn hình phải làm hai việc, mà con
       số tiền thật nằm ở bảng lương chứ không phải ở đây. */
    'employee' => ['id' => (int)$emp['id'], 'name' => $emp['name'],
                   'rate' => $laQuanLy ? (float)$emp['rate'] : null],
    'month'    => $month,
    'rows'     => $rows,
    'total_hours' => round($tongGio, 2),
    'work_days'   => $soNgayLam,
    'departments' => $laQuanLy ? $bangBp
                   : array_map(function ($b) {
                       unset($b['rate'], $b['pay']);
                       return $b;
                     }, $bangBp),
    'can_edit'    => $laQuanLy,
    'total_pay'   => ($laQuanLy && $duTien) ? round($tienTong, 1) : null,
    /* Việc ngoài luồng: nhân viên thấy ngay hôm nào đạt mốc gì, cộng bao
       nhiêu — khỏi chờ tới bảng lương cuối tháng mới biết. */
    'side'        => shNgoaiLuongThang($eid, $month),
  ]);
}

/* Ghi chú cho một ngày công — chỗ để dán những dòng như "1200 nước hoa 56K/8"
   vẫn ghi tay trong bảng cũ. Gắn vào ca đầu tiên của ngày đó. */
case 'note_save': {
  $u   = shRequireManager();
  $id  = (int)inp('attendance_id', 0);
  $note = mb_substr(trim((string)inp('note', '')), 0, 300);
  if (!$id) out(['ok' => false, 'error' => 'Thiếu ngày công.'], 400);

  db()->prepare('UPDATE attendance SET note = ? WHERE id = ?')->execute([$note, $id]);
  shAudit((int)$u['id'], 'note_save', "#$id");
  out(['ok' => true]);
}

/* ---------------- quản lý sửa công ---------------- */

/* Sửa giờ vào / giờ ra của một ca, hoặc thêm hẳn một ca cho ngày nhân viên
   quên chấm. Chỉ quản lý và chủ.

   Sửa xong vẫn để lại vết: giá trị cũ ghi vào attendance_edits, ca bị gắn
   cờ EDITED, và audit_log ghi ai sửa. Bảng lương lấy số từ attendance, nên
   nếu sửa mà không để vết thì đúng bằng Google Sheet — cuối tháng không ai
   chứng minh được con số đã từng khác. */
case 'attendance_save': {
  $u    = shRequireManager();
  $id   = (int)inp('id', 0);
  $eid  = (int)inp('employee_id', 0);
  $date = (string)inp('date', '');
  $vao  = (string)inp('in', '');
  $ra   = trim((string)inp('out', ''));
  $note = mb_substr(trim((string)inp('note', '')), 0, 300);
  $lyDo = mb_substr(trim((string)inp('reason', '')), 0, 200);
  /* Phân biệt "không gửi bộ phận" với "gửi 0 = chưa ghi". Không phân biệt
     thì một bản app cũ sửa giờ xong là xoá sạch bộ phận của ca đó, và tiền
     lương âm thầm nhảy về hệ số chung. */
  $coBp = inp('department_id') !== null;
  $bp   = $coBp ? (int)inp('department_id') : 0;

  if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $date))
    out(['ok' => false, 'error' => 'Ngày không hợp lệ.'], 400);
  if (!preg_match('/^\d{1,2}:\d{2}$/', $vao))
    out(['ok' => false, 'error' => 'Giờ vào phải có dạng 08:00.'], 400);
  if ($ra !== '' && !preg_match('/^\d{1,2}:\d{2}$/', $ra))
    out(['ok' => false, 'error' => 'Giờ ra phải có dạng 17:30, hoặc để trống nếu chưa ra.'], 400);

  $tIn  = strtotime($date . ' ' . $vao);
  $tOut = $ra !== '' ? strtotime($date . ' ' . $ra) : null;
  if ($tIn === false || ($ra !== '' && $tOut === false))
    out(['ok' => false, 'error' => 'Không đọc được giờ đã nhập.'], 400);

  db()->beginTransaction();      // bấm Lưu hai lần liền: lần sau phải thấy ca vừa thêm mới báo trùng giờ được
  if ($id > 0) {
    $st = db()->prepare('SELECT * FROM attendance WHERE id = ?');
    $st->execute([$id]);
    $cu = $st->fetch();
    if (!$cu) out(['ok' => false, 'error' => 'Không tìm thấy ca này.'], 404);
    $eid = (int)$cu['employee_id'];
  } else {
    if (!$eid) out(['ok' => false, 'error' => 'Chưa chọn nhân viên.'], 400);
    $st = db()->prepare("SELECT 1 FROM employees WHERE id = ? AND role <> 'counter'");
    $st->execute([$eid]);
    if (!$st->fetchColumn()) out(['ok' => false, 'error' => 'Không có nhân viên này.'], 404);
    $cu = null;
  }

  /* Ô giờ chỉ có giờ:phút. Người ta không đổi giờ (chỉ thêm ghi chú, chọn bộ
     phận) thì giữ nguyên giây đã chấm, đừng cắt đi rồi ghi là "đã sửa giờ". */
  if ($cu && date('Y-m-d H:i', (int)$cu['clock_in_at']) === date('Y-m-d H:i', $tIn)) $tIn = (int)$cu['clock_in_at'];
  if ($cu && $tOut !== null && $cu['clock_out_at'] !== null && (int)$cu['clock_out_at'] >= (int)$tIn
      && date('H:i', (int)$cu['clock_out_at']) === date('H:i', $tOut)
      && (int)$cu['clock_out_at'] - (int)$tIn < 86400) $tOut = (int)$cu['clock_out_at'];

  /* Ca đêm: ra 02:00 của hôm sau, không phải 02:00 cùng ngày. Nhưng gõ nhầm
     giờ ra (vào 14:00, ra 09:00) cũng rơi vào đây và thành 19 tiếng công —
     nên chặn ở đúng mức "ca quá dài" mà app vẫn dùng. */
  $quaDem = false;
  if ($tOut !== null && $tOut < $tIn) { $tOut += 86400; $quaDem = true; }
  if ($tOut !== null && $tOut - $tIn > SH_MAX_SHIFT_HOURS * 3600)
    out(['ok' => false, 'error' => $quaDem
      ? "Giờ ra $ra sớm hơn giờ vào $vao — tính sang hôm sau thì ca dài " . round(($tOut - $tIn) / 3600, 1) . ' tiếng. Xem lại giờ ra.'
      : 'Một ca không quá ' . SH_MAX_SHIFT_HOURS . ' tiếng. Làm hai ca thì nhập thành hai ca riêng.'], 400);
  if ($tIn > time() + 300)
    out(['ok' => false, 'error' => 'Giờ vào nằm ở tương lai.'], 400);
  if ($tOut !== null && $tOut > time() + 300)
    out(['ok' => false, 'error' => 'Giờ ra nằm ở tương lai — chưa ra ca thì để trống giờ ra.'], 400);

  /* Bộ phận. Người làm một bên mà để "chưa ghi" thì máy tự điền như lúc họ
     tự bấm vào ca — để trống là giờ đó không khớp dòng lương nào, làm mà
     không được trả. Làm nhiều bên thì phải chọn: mỗi bên một hệ số. */
  if ($bp > 0) {
    $st = db()->prepare('SELECT 1 FROM departments WHERE id = ?');
    $st->execute([$bp]);
    if (!$st->fetchColumn()) out(['ok' => false, 'error' => 'Bộ phận này không còn nữa.'], 400);
  } elseif (!$cu || $coBp || $cu['department_id'] === null) {
    $bp = shBpDuyNhat($eid);
    $coBp = $coBp || $bp > 0;
    if ($bp <= 0 && !$cu) {
      $st = db()->prepare('SELECT COUNT(*) FROM employee_departments WHERE employee_id = ?');
      $st->execute([$eid]);
      if ((int)$st->fetchColumn() > 1)
        out(['ok' => false, 'error' => 'Người này làm nhiều bộ phận — chọn ca này thuộc bên nào để tính đúng hệ số.'], 400);
    }
  }

  /* Một người chỉ được có một ca đang mở. Cơ sở dữ liệu tự chặn bằng chỉ
     mục, nhưng chặn ở đây thì báo được câu tử tế thay vì lỗi SQL. */
  if ($tOut === null) {
    $st = db()->prepare('SELECT id FROM attendance
                          WHERE employee_id = ? AND clock_out_at IS NULL AND id <> ?');
    $st->execute([$eid, $id]);
    if ($st->fetch())
      out(['ok' => false,
           'error' => 'Người này đang có một ca chưa chấm ra. Điền giờ ra cho ca đó trước.'], 409);
  }
  if ($t = shCaTrungGio($eid, $tIn, $tOut, $id))
    out(['ok' => false, 'error' => 'Trùng giờ với ca ' . shChuCa($t) . ' của chính người này — lưu là trả công hai lần. '
      . ($cu ? 'Sửa lại giờ, hoặc xoá ca thừa.' : 'Muốn sửa ca đã có thì bấm vào ca đó, đừng thêm ca mới.')], 409);

  if ($cu) {
    /* Ghi vết trước khi ghi đè, và ghi cả hai cột nếu cả hai cùng đổi. */
    $vet = db()->prepare('INSERT INTO attendance_edits
        (attendance_id, requested_by, field, old_value, new_value, reason,
         status, decided_by, decided_at, created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?)');
    $now = time();
    $ghi = function ($field, $old, $new) use ($vet, $id, $u, $lyDo, $now) {
      if ((int)$old === (int)$new) return;
      $vet->execute([$id, (int)$u['id'], $field, $old !== null ? (int)$old : null,
                     $new !== null ? (int)$new : null,
                     $lyDo !== '' ? $lyDo : 'quản lý sửa tay',
                     'approved', (int)$u['id'], $now, $now]);
    };
    $ghi('clock_in_at',  $cu['clock_in_at'],  $tIn);
    $ghi('clock_out_at', $cu['clock_out_at'], $tOut);
    $doiGio = (int)$cu['clock_in_at'] !== $tIn || ($cu['clock_out_at'] === null) !== ($tOut === null)
           || (int)$cu['clock_out_at'] !== (int)$tOut;

    db()->prepare('UPDATE attendance SET clock_in_at = ?, clock_out_at = ?,
                          work_date = ?, note = ? WHERE id = ?')
        ->execute([$tIn, $tOut, $date, $note, $id]);
    if ($coBp)
      db()->prepare('UPDATE attendance SET department_id = ? WHERE id = ?')
          ->execute([$bp > 0 ? $bp : null, $id]);
    if ($doiGio) shAddFlag($id, 'EDITED');
    /* Quản lý đã mở ra xem và lưu — ca ra trễ coi như đã duyệt. */
    if ($tOut !== null) shDelFlag($id, 'OUT_LATE');

    /* Đã điền giờ ra tử tế thì không còn là "quên chấm ra" nữa. Cờ TOO_LONG
       cũng vậy — nếu ca sau khi sửa đã về mức bình thường. */
    if ($tOut !== null && $tOut > $tIn) shDelFlag($id, 'NO_CLOCK_OUT');
    if ($tOut !== null) db()->prepare('UPDATE attendance SET out_claim = NULL WHERE id = ?')->execute([$id]);
    if ($tOut !== null && ($tOut - $tIn) / 3600 <= SH_MAX_SHIFT_HOURS) shDelFlag($id, 'TOO_LONG');

    shAudit((int)$u['id'], 'attendance_edit',
            "#$id nv$eid $date " . date('H:i', $tIn) . '→' .
            ($tOut !== null ? date('H:i', $tOut) : 'chưa ra'));
  } else {
    db()->prepare('INSERT INTO attendance
        (employee_id, work_date, clock_in_at, clock_out_at, department_id,
         in_method, out_method, flags, note, created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?)')
      ->execute([$eid, $date, $tIn, $tOut, $bp > 0 ? $bp : null, 'manual',
                 $tOut !== null ? 'manual' : null, 'EDITED', $note, time()]);
    $id = (int)db()->lastInsertId();
    shAudit((int)$u['id'], 'attendance_add',
            "#$id nv$eid $date " . date('H:i', $tIn) . '→' .
            ($tOut !== null ? date('H:i', $tOut) : 'chưa ra'));
  }

  db()->commit();
  out(['ok' => true, 'id' => $id]);
}

/* Quản lý xem ca ra trễ hẳn so với giờ hết ca và thấy giờ đó ĐÚNG:
   gỡ cờ, không đổi giờ. Trước đây muốn hết nhắc phải mở ra lưu lại. */
case 'attendance_ok': {
  $u  = shRequireManager();
  $id = (int)inp('id', 0);
  $st = db()->prepare('SELECT * FROM attendance WHERE id = ?');
  $st->execute([$id]);
  $a = $st->fetch();
  if (!$a) out(['ok' => false, 'error' => 'Không tìm thấy ca này.'], 404);
  if ($a['clock_out_at'] === null || (int)$a['clock_out_at'] <= (int)$a['clock_in_at'])
    out(['ok' => false, 'error' => 'Ca này chưa có giờ ra — bấm "Sửa tay" để điền.'], 400);
  /* Ca dài quá mức thì không cho gật bừa một chạm — cả ngày công khống. */
  if (strpos((string)$a['flags'], 'TOO_LONG') !== false)
    out(['ok' => false, 'error' => 'Ca này dài quá ' . SH_MAX_SHIFT_HOURS . ' tiếng — bấm "Sửa tay" để điền giờ ra đúng.'], 400);
  shDelFlag($id, 'OUT_LATE');
  shAudit((int)$u['id'], 'attendance_ok', "#$id nv{$a['employee_id']} " . shChuCa($a));
  out(['ok' => true]);
}

/* Xoá hẳn một ca chấm nhầm. Bản ghi đi mất, nên phải để lại vết ở audit_log
   — đó là chỗ duy nhất còn nhớ nó từng tồn tại. */
case 'attendance_del': {
  $u  = shRequireManager();
  $id = (int)inp('id', 0);

  $st = db()->prepare('SELECT a.*, e.name FROM attendance a
                         JOIN employees e ON e.id = a.employee_id WHERE a.id = ?');
  $st->execute([$id]);
  $r = $st->fetch();
  if (!$r) out(['ok' => false, 'error' => 'Không tìm thấy ca này.'], 404);

  db()->prepare('DELETE FROM attendance WHERE id = ?')->execute([$id]);
  shAudit((int)$u['id'], 'attendance_del',
          "{$r['name']} {$r['work_date']} " . date('H:i', (int)$r['clock_in_at']) .
          ($r['clock_out_at'] !== null ? '→' . date('H:i', (int)$r['clock_out_at']) : ''));
  out(['ok' => true]);
}

/* Đặt hệ số (tiền một giờ) cho nhân viên. */
case 'rate_save': {
  $u    = shRequireManager();
  $eid  = (int)inp('employee_id', 0);
  $bp   = (int)inp('department_id', 0);
  $rate = (float)inp('rate', 0);
  if (!$eid) out(['ok' => false, 'error' => 'Thiếu nhân viên.'], 400);
  if ($rate < 0 || $rate > 100000) out(['ok' => false, 'error' => 'Hệ số không hợp lệ.'], 400);

  /* Người chỉ làm một bên thì chỉ có MỘT hệ số. Ghi thành hệ số riêng của bên
     đó là nó âm thầm thắng con số ở màn Nhân viên: sửa ở đó bao nhiêu lần
     lương vẫn không đổi. */
  if ($bp > 0 && shBpDuyNhat($eid) === $bp) {
    db()->prepare('DELETE FROM employee_rates WHERE employee_id = ? AND department_id = ?')->execute([$eid, $bp]);
    if ($rate > 0) $bp = 0;
    else out(['ok' => true, 'bang_cu' => []]);
  }

  if ($bp > 0) {
    /* Hệ số riêng cho một bộ phận. Đặt về 0 thì xoá dòng riêng đi, tức là
       quay lại lấy hệ số chung — chứ không phải "bên này trả 0 đồng". */
    if ($rate > 0) {
      db()->prepare('INSERT INTO employee_rates (employee_id, department_id, rate)
                     VALUES (?,?,?)
                     ON CONFLICT(employee_id, department_id) DO UPDATE SET rate = excluded.rate')
          ->execute([$eid, $bp, $rate]);
    } else {
      db()->prepare('DELETE FROM employee_rates WHERE employee_id = ? AND department_id = ?')
          ->execute([$eid, $bp]);
    }
    shAudit((int)$u['id'], 'rate_save', "nv$eid bp$bp = $rate");
  } else {
    db()->prepare('UPDATE employees SET rate = ? WHERE id = ?')->execute([$rate, $eid]);
    shAudit((int)$u['id'], 'rate_save', "nv$eid = $rate");
  }
  out(['ok' => true, 'bang_cu' => shDongGiaCu($eid)]);
}

/* ===== sổ tay hỏi – đáp ===== */

/* Ai đăng nhập cũng đọc được. Nhân viên chỉ thấy điều đã cho hiện; quản lý
   thấy cả bản nháp + các câu hỏi đang chờ. mark = đánh dấu đã đọc tới giờ. */
case 'handbook_list': {
  $u   = shRequireUser();
  $ql  = in_array($u['role'], ['manager', 'owner'], true);
  $uid = (int)$u['id'];
  $moc = (int)shSetting('sotay_seen_' . $uid, '0');
  shSoTayChiaMuc();
  [$cats, $rows] = shSoTayCay($ql);
  foreach ($rows as &$r) $r['new'] = $r['active'] && $r['updated_at'] > $moc;
  unset($r);
  $sua = function ($a) {
    return ['id' => (int)$a['id'], 'text' => $a['text'], 'status' => $a['status'], 'name' => $a['name'] ?? null,
            'answer_no' => $a['answer_no'] !== null ? (int)$a['answer_no'] : null, 'reply' => $a['reply'],
            'created_at' => (int)$a['created_at'], 'answered_at' => (int)$a['answered_at'], 'unseen' => $a['status'] === 'answered' && !(int)$a['seen_at']];
  };
  $st = db()->prepare('SELECT * FROM handbook_asks WHERE employee_id = ? ORDER BY id DESC LIMIT 10');
  $st->execute([$uid]);
  $cuaToi = array_map($sua, $st->fetchAll());
  $cho = [];
  if ($ql) $cho = array_map($sua, db()->query("SELECT a.*, e.name FROM handbook_asks a JOIN employees e ON e.id = a.employee_id
                                               WHERE a.status = 'pending' ORDER BY a.id")->fetchAll());
  if (inp('mark')) {
    shSetSetting('sotay_seen_' . $uid, (string)time());
    db()->prepare("UPDATE handbook_asks SET seen_at = ? WHERE employee_id = ? AND status = 'answered' AND seen_at = 0")
        ->execute([time(), $uid]);
  }
  out(['ok' => true, 'cats' => $cats, 'rows' => $rows, 'my_asks' => $cuaToi, 'asks' => $cho, 'can_edit' => $ql]);
}

case 'handbook_save': {
  $u  = shRequireManager();
  shSoTayChiaMuc();
  $id = (int)inp('id', 0);
  /* Chỉ nhận chữ — gửi mảng lên thì coi như bỏ trống, không thành "Array". */
  $chu  = function ($k) { $v = inp($k, ''); return is_scalar($v) ? trim((string)$v) : ''; };
  $ten  = mb_substr($chu('title'), 0, 200);
  $than = mb_substr(rtrim($chu('body')), 0, 6000);
  $hien = inp('active') === null ? 1 : (int)(bool)inp('active');
  if ($ten === '') out(['ok' => false, 'error' => 'Chưa viết câu hỏi / tiêu đề.'], 400);
  $cu = null;
  if ($id > 0) {
    $st = db()->prepare('SELECT * FROM handbook WHERE id = ?');
    $st->execute([$id]);
    $cu = $st->fetch();
    if (!$cu) out(['ok' => false, 'error' => 'Điều này không còn nữa.'], 404);
  }
  /* Mục cha: chọn mục có sẵn, hoặc gõ tên mục mới. */
  $mucMoi = mb_substr($chu('cat_new'), 0, 40);
  if ($mucMoi !== '') $cid = shSoTayMucTheoTen($mucMoi);
  else {
    $cid = (int)inp('cat_id', 0);
    $st = db()->prepare('SELECT 1 FROM handbook_cats WHERE id = ?');
    $st->execute([$cid]);
    if (!$st->fetchColumn()) out(['ok' => false, 'error' => 'Chọn mục cho điều này.'], 400);
  }
  /* Điều mới, hoặc chuyển sang mục khác → đứng cuối mục đó. */
  $cuoi = function () use ($cid) {
    $st = db()->prepare('SELECT COALESCE(MAX(pos), -1) + 1 FROM handbook WHERE cat_id = ?');
    $st->execute([$cid]);
    return (int)$st->fetchColumn();
  };
  $now = time();
  if ($cu) {
    /* Chỉ khi nội dung đổi (hoặc vừa cho hiện) mới tính là "mới" với nhân
       viên — đổi mục hay thứ tự thì không làm phiền ai. */
    $doi = $ten !== $cu['title'] || $than !== $cu['body'] || ($hien && !(int)$cu['active']);
    $pos = (int)$cu['cat_id'] === $cid ? (int)$cu['pos'] : $cuoi();
    db()->prepare('UPDATE handbook SET title = ?, body = ?, cat_id = ?, pos = ?, active = ?, updated_at = ? WHERE id = ?')
        ->execute([$ten, $than, $cid, $pos, $hien, $doi ? $now : (int)$cu['updated_at'], $id]);
    $so = (int)$cu['no'];
  } else {
    /* Câu hỏi cũ trỏ tới điều theo số này — xoá điều rồi dùng lại số thì câu
       trả lời cũ trỏ nhầm sang điều mới. */
    $so = 1 + (int)db()->query('SELECT MAX(COALESCE((SELECT MAX(no) FROM handbook), 0),
                                           COALESCE((SELECT MAX(answer_no) FROM handbook_asks), 0))')->fetchColumn();
    db()->prepare('INSERT INTO handbook (no, title, body, grp, cat_id, pos, active, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
        ->execute([$so, $ten, $than, '', $cid, $cuoi(), $hien, (int)$u['id'], $now, $now]);
    $id = (int)db()->lastInsertId();
  }
  /* Viết điều này để trả lời một câu hỏi đang chờ → đóng luôn câu hỏi đó. */
  $hoi = (int)inp('ask_id', 0);
  if ($hoi > 0)
    db()->prepare("UPDATE handbook_asks SET status = 'answered', answer_no = ?, answered_at = ?, answered_by = ?, seen_at = 0 WHERE id = ?")
        ->execute([$so, $now, (int)$u['id'], $hoi]);
  $ma = shSoTayMa($id);
  shAudit((int)$u['id'], 'handbook_save', ($ma !== '' ? "điều $ma" : 'nháp') . ": $ten");
  out(['ok' => true, 'id' => $id, 'no' => $so, 'code' => $ma]);
}

/* Đổi thứ tự một điều trong mục (dir = -1 lên, 1 xuống). Mã các điều trong
   mục đổi theo — chủ chủ động bấm nên chủ biết. */
case 'handbook_move': {
  $u  = shRequireManager();
  $id = (int)inp('id', 0);
  $st = db()->prepare('SELECT cat_id FROM handbook WHERE id = ?');
  $st->execute([$id]);
  $cid = $st->fetchColumn();
  if ($cid === false) out(['ok' => false, 'error' => 'Điều này không còn nữa.'], 404);
  $st = db()->prepare('SELECT id FROM handbook WHERE cat_id = ? ORDER BY pos, id');
  $st->execute([(int)$cid]);
  shDoiThuTu('handbook', array_map('intval', $st->fetchAll(PDO::FETCH_COLUMN)), $id, (int)inp('dir', 0));
  out(['ok' => true, 'code' => shSoTayMa($id)]);
}

/* Mục cha: thêm / đổi tên (id = 0 là thêm). */
case 'handbook_cat_save': {
  $u   = shRequireManager();
  $id  = (int)inp('id', 0);
  $ten = is_scalar(inp('name', '')) ? mb_substr(trim((string)inp('name', '')), 0, 40) : '';
  if ($ten === '') out(['ok' => false, 'error' => 'Chưa có tên mục.'], 400);
  if ($id > 0) {
    db()->prepare('UPDATE handbook_cats SET name = ? WHERE id = ?')->execute([$ten, $id]);
  } else {
    $id = shSoTayMucTheoTen($ten);
  }
  shAudit((int)$u['id'], 'handbook_cat_save', $ten);
  out(['ok' => true, 'id' => $id]);
}

case 'handbook_cat_move': {
  $u = shRequireManager();
  $ids = array_map('intval', db()->query('SELECT id FROM handbook_cats ORDER BY pos, id')->fetchAll(PDO::FETCH_COLUMN));
  shDoiThuTu('handbook_cats', $ids, (int)inp('id', 0), (int)inp('dir', 0));
  out(['ok' => true]);
}

/* Xoá mục: chỉ khi đã trống — điều bên trong phải chuyển đi hoặc xoá trước,
   không thì mất cả loạt điều mà không ai để ý. */
case 'handbook_cat_del': {
  $u  = shRequireManager();
  $id = (int)inp('id', 0);
  $st = db()->prepare('SELECT COUNT(*) FROM handbook WHERE cat_id = ?');
  $st->execute([$id]);
  if ((int)$st->fetchColumn() > 0)
    out(['ok' => false, 'error' => 'Mục này còn điều bên trong — chuyển các điều sang mục khác (Sửa → Mục) hoặc xoá trước.'], 409);
  db()->prepare('DELETE FROM handbook_cats WHERE id = ?')->execute([$id]);
  shAudit((int)$u['id'], 'handbook_cat_del', "mục #$id");
  out(['ok' => true]);
}

case 'handbook_del': {
  $u  = shRequireManager();
  $id = (int)inp('id', 0);
  $st = db()->prepare('SELECT no, title FROM handbook WHERE id = ?');
  $st->execute([$id]);
  $r = $st->fetch();
  if (!$r) out(['ok' => false, 'error' => 'Điều này không còn nữa.'], 404);
  $ma = shSoTayMa($id);
  db()->prepare('DELETE FROM handbook WHERE id = ?')->execute([$id]);
  shAudit((int)$u['id'], 'handbook_del', ($ma !== '' ? "điều $ma" : 'nháp') . ": {$r['title']}");
  out(['ok' => true]);
}

/* Nhân viên gửi câu hỏi / góp ý. */
case 'handbook_ask': {
  $u = shRequireUser();
  $chu = is_scalar(inp('text', '')) ? mb_substr(trim((string)inp('text', '')), 0, 600) : '';
  if (mb_strlen($chu) < 5) out(['ok' => false, 'error' => 'Viết rõ câu hỏi / góp ý một chút nhé.'], 400);
  $st = db()->prepare("SELECT COUNT(*) FROM handbook_asks WHERE employee_id = ? AND status = 'pending'");
  $st->execute([(int)$u['id']]);
  if ((int)$st->fetchColumn() >= 5) out(['ok' => false, 'error' => 'Bạn đang có 5 câu chờ trả lời — đợi quản lý trả lời bớt đã.'], 429);
  db()->prepare('INSERT INTO handbook_asks (employee_id, text, created_at) VALUES (?,?,?)')->execute([(int)$u['id'], $chu, time()]);
  out(['ok' => true]);
}

/* Quản lý trả lời một câu hỏi: chỉ tới một điều có sẵn và / hoặc nhắn một
   câu; hoặc xoá câu hỏi (del). */
case 'handbook_answer': {
  $u  = shRequireManager();
  $id = (int)inp('id', 0);
  $st = db()->prepare('SELECT id FROM handbook_asks WHERE id = ?');
  $st->execute([$id]);
  if (!$st->fetchColumn()) out(['ok' => false, 'error' => 'Câu hỏi này không còn nữa.'], 404);
  if (inp('del')) {
    db()->prepare('DELETE FROM handbook_asks WHERE id = ?')->execute([$id]);
    out(['ok' => true]);
  }
  $so  = (int)inp('answer_no', 0);
  $loi = is_scalar(inp('reply', '')) ? mb_substr(trim((string)inp('reply', '')), 0, 600) : '';
  if ($so > 0) {
    $st = db()->prepare('SELECT 1 FROM handbook WHERE no = ? AND active = 1');
    $st->execute([$so]);
    if (!$st->fetchColumn()) out(['ok' => false, 'error' => 'Điều đó chưa hiện cho nhân viên.'], 400);
  }
  if ($so <= 0 && $loi === '') out(['ok' => false, 'error' => 'Chọn một điều hoặc viết câu trả lời.'], 400);
  db()->prepare("UPDATE handbook_asks SET status = 'answered', answer_no = ?, reply = ?, answered_at = ?, answered_by = ?, seen_at = 0 WHERE id = ?")
      ->execute([$so > 0 ? $so : null, $loi, time(), (int)$u['id'], $id]);
  out(['ok' => true]);
}

/* Sổ tay còn trống: dựng sẵn vài điều MẪU soạn từ hợp đồng giao khoán và
   cách app đang chạy — ở dạng NHÁP, chủ đọc lại, sửa cho đúng ý rồi mới
   bấm cho hiện. */
case 'handbook_seed': {
  $u = shRequireManager();
  if ((int)db()->query('SELECT COUNT(*) FROM handbook')->fetchColumn() > 0)
    out(['ok' => false, 'error' => 'Sổ tay đã có nội dung — mẫu chỉ dùng khi còn trống.'], 409);
  [$min, $max] = shGioiHanCa();
  $cc = shDieuKienCC(); $bac = shBacLuong();
  $k = function ($v) { return number_format($v * 1000, 0, ',', '.') . 'đ'; };
  $lv = [];
  foreach ($bac as $i => $b)
    $lv[] = "  • Level $i — " . ($b['m'] ? "đủ {$b['m']} tháng chính thức" : 'tháng đầu chính thức') . ': thâm niên +' . $k($b['tn']) . '/giờ, chuyên cần ' . $k($b['cc']) . '/tháng';
  $mau = [
    ['Chấm công', 'Quên bấm RA CA thì làm sao?',
     "Quá " . SH_MAX_SHIFT_HOURS . " tiếng không bấm Ra ca, máy tự đóng ca đó với 0 giờ công.\n\nLần sau mở app, bạn sẽ thấy khung vàng “Bạn quên chấm ra”:\n  1. Điền giờ bạn về thật hôm đó.\n  2. Bấm “Báo giờ về”.\n  3. Quản lý duyệt là công được tính lại.\n\nKhông cần nhắn riêng. Nhớ bấm RA CA trước khi về."],
    ['Chấm công', 'Vào ca trễ mấy phút thì bị tính là đi trễ?',
     "App so giờ bạn bấm VÀO CA với giờ bắt đầu ca.\n  • Bấm muộn trong {$cc['du']} phút đầu: chưa tính trễ.\n  • Muộn hơn: tính 1 lần trễ.\n\nTheo hợp đồng nên có mặt trước giờ ca 10 phút để nhận bàn giao."],
    ['Lương & thưởng', 'Thưởng chuyên cần tính thế nào?',
     "Mỗi tháng đạt đủ các điều kiện sau thì có thưởng chuyên cần:\n  • Làm đủ các ca đã được xếp, tối thiểu {$cc['buoi']} buổi/tháng (làm từ nửa ca trở lên mới tính 1 buổi).\n  • Không vắng ca nào đã xếp.\n  • Đi trễ không quá {$cc['tre']} lần, mỗi lần không quá {$cc['phut']} phút.\n  • Không nghỉ đột xuất (báo nghỉ dưới 24 giờ).\n\nThiếu một điều kiện là tháng đó không đạt. Mức thưởng theo Level — xem điều Level và thâm niên ở cùng mục."],
    ['Lương & thưởng', 'Level và thâm niên tính thế nào?',
     "Level tính theo thời gian làm chính thức (không tính giai đoạn đào tạo), kèm đánh giá đạt:\n" . implode("\n", $lv) . "\n\nThâm niên = số giờ làm × mức của Level. Bảng lương tự tính, bạn xem ở Thêm → Lương của tôi."],
    ['Ca làm', 'Đăng ký ca tuần sau khi nào? Mỗi tuần làm mấy buổi?',
     "  • Đăng ký buổi rảnh của tuần kế tiếp trên app (mục Lịch trực) trước 19:00 thứ Bảy.\n  • Mỗi người được xếp khoảng {$min}–{$max} buổi/tuần, tối thiểu {$cc['buoi']} buổi/tháng.\n  • Ca đã được xếp và chốt là ca cam kết."],
    ['Ca làm', 'Muốn đổi ca hoặc nhờ người trực hộ thì sao?',
     "  • Báo quản lý xác nhận trước ít nhất 24 giờ.\n  • Tối đa 2 lần/tháng.\n  • Người trực hộ đi trễ, bỏ ca hoặc làm sai thì người nhờ cũng mất chuyên cần tháng đó."],
  ];
  $ins = db()->prepare('INSERT INTO handbook (no, title, body, grp, cat_id, pos, active, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,0,?,?,?)');
  $now = time();
  $so = (int)db()->query('SELECT COALESCE(MAX(no), 0) FROM handbook')->fetchColumn();
  foreach ($mau as $i => $m) $ins->execute([$so + $i + 1, $m[1], $m[2], '', shSoTayMucTheoTen($m[0]), $i, (int)$u['id'], $now, $now]);
  shAudit((int)$u['id'], 'handbook_seed', count($mau) . ' điều mẫu (nháp)');
  out(['ok' => true, 'count' => count($mau)]);
}

/* ===== sửa chữa – bảo hành thiết bị ===== */

/* Danh sách cho chủ / quản lý: mới sửa trước. Ảnh không gửi kèm (nặng), chỉ đếm. */
case 'repair_list': {
  shRequireManager();
  $rows = db()->query("SELECT r.*, (SELECT COUNT(*) FROM repair_photos p WHERE p.repair_id = r.id) photos,
                              c.name created_name, e.name updated_name
                         FROM repairs r LEFT JOIN employees c ON c.id = r.created_by LEFT JOIN employees e ON e.id = r.updated_by
                        ORDER BY r.fix_date DESC, r.id DESC")->fetchAll();
  out(['ok' => true, 'rows' => array_map('shBaoHanhDong', $rows), 'today' => date('Y-m-d')]);
}

case 'repair_get': {
  $u  = shRequireManager();
  $id = (int)inp('id', 0);
  $st = db()->prepare("SELECT r.*, 0 photos, c.name created_name, e.name updated_name
                         FROM repairs r LEFT JOIN employees c ON c.id = r.created_by LEFT JOIN employees e ON e.id = r.updated_by WHERE r.id = ?");
  $st->execute([$id]);
  $r = $st->fetch();
  if (!$r) out(['ok' => false, 'error' => 'Không còn mục sửa chữa này.'], 404);
  $st = db()->prepare('SELECT p.id, p.photo, p.created_at, p.employee_id, e.name FROM repair_photos p LEFT JOIN employees e ON e.id = p.employee_id WHERE p.repair_id = ? ORDER BY p.id');
  $st->execute([$id]);
  $ph = array_map(function ($p) use ($u) {
    return ['id' => (int)$p['id'], 'photo' => $p['photo'], 'at' => (int)$p['created_at'], 'name' => $p['name'], 'can_del' => shXoaAnhSuaDuoc($u, $p)];
  }, $st->fetchAll());
  $row = shBaoHanhDong($r);
  $row['photos'] = count($ph);
  out(['ok' => true, 'row' => $row, 'photos' => $ph, 'today' => date('Y-m-d')]);
}

case 'repair_save': {
  $u  = shRequireManager();
  $id = (int)inp('id', 0);
  $chu = function ($k, $n) { $v = inp($k, ''); return is_scalar($v) ? mb_substr(trim((string)$v), 0, $n) : ''; };
  $may  = $chu('device', 120);
  $ngay = $chu('fix_date', 10);
  if ($may === '') out(['ok' => false, 'error' => 'Chưa ghi thiết bị nào được sửa.'], 400);
  if (!shNgayHopLe($ngay)) out(['ok' => false, 'error' => 'Ngày sửa chưa đúng.'], 400);
  $thang = max(0, min(120, (int)inp('months', 0)));
  $han   = $chu('until', 10);
  if ($han === '' && $thang > 0) $han = shCongThang($ngay, $thang);
  if ($han !== '' && !shNgayHopLe($han)) out(['ok' => false, 'error' => 'Ngày hết bảo hành chưa đúng.'], 400);
  if ($han !== '' && $han < $ngay) out(['ok' => false, 'error' => 'Ngày hết bảo hành đang trước ngày sửa.'], 400);
  $v = [$may, $ngay, $chu('vendor', 120), $chu('phone', 30), rtrim($chu('work', 4000)), max(0, (int)inp('cost', 0)),
        $thang, $han, rtrim($chu('note', 4000))];
  $now = time();
  if ($id > 0) {
    $st = db()->prepare('SELECT 1 FROM repairs WHERE id = ?');
    $st->execute([$id]);
    if (!$st->fetchColumn()) out(['ok' => false, 'error' => 'Không còn mục sửa chữa này.'], 404);
    db()->prepare('UPDATE repairs SET device = ?, fix_date = ?, vendor = ?, phone = ?, work = ?, cost = ?, months = ?, until = ?, note = ?,
                   updated_by = ?, updated_at = ? WHERE id = ?')->execute(array_merge($v, [(int)$u['id'], $now, $id]));
  } else {
    db()->prepare('INSERT INTO repairs (device, fix_date, vendor, phone, work, cost, months, until, note, created_by, created_at, updated_by, updated_at)
                   VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)')->execute(array_merge($v, [(int)$u['id'], $now, (int)$u['id'], $now]));
    $id = (int)db()->lastInsertId();
  }
  /* Nhật ký thao tác giữ lại từng lần ghi / sửa — sau này cãi nhau thì có dấu vết. */
  shAudit((int)$u['id'], 'repair_save', "#$id $may · sửa $ngay" . ($han !== '' ? " · BH tới $han" : ' · không BH'));
  out(['ok' => true, 'id' => $id, 'until' => $han]);
}

/* Ảnh hoá đơn / phiếu bảo hành / máy sau khi sửa — app đã thu nhỏ sẵn. */
case 'repair_photo_add': {
  $u  = shRequireManager();
  $id = (int)inp('id', 0);
  $a  = is_string(inp('photo')) ? inp('photo') : '';
  $st = db()->prepare('SELECT COUNT(*) FROM repair_photos WHERE repair_id = ?');
  $st->execute([$id]);
  $co = (int)$st->fetchColumn();
  $st = db()->prepare('SELECT 1 FROM repairs WHERE id = ?');
  $st->execute([$id]);
  if (!$st->fetchColumn()) out(['ok' => false, 'error' => 'Không còn mục sửa chữa này.'], 404);
  if ($co >= 10) out(['ok' => false, 'error' => 'Mỗi lần sửa giữ tối đa 10 ảnh.'], 400);
  if (strlen($a) > 1500000 || !preg_match('#^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$#', $a))
    out(['ok' => false, 'error' => 'Ảnh không đọc được — chụp lại thử.'], 400);
  db()->prepare('INSERT INTO repair_photos (repair_id, photo, employee_id, created_at) VALUES (?,?,?,?)')->execute([$id, $a, (int)$u['id'], time()]);
  out(['ok' => true, 'id' => (int)db()->lastInsertId()]);
}

case 'repair_photo_del': {
  $u  = shRequireManager();
  $id = (int)inp('id', 0);
  $st = db()->prepare('SELECT repair_id, employee_id, created_at FROM repair_photos WHERE id = ?');
  $st->execute([$id]);
  $p = $st->fetch();
  if (!$p) out(['ok' => false, 'error' => 'Ảnh này không còn.'], 404);
  if (!shXoaAnhSuaDuoc($u, $p))
    out(['ok' => false, 'error' => 'Ảnh đã lưu làm bằng chứng — chỉ chủ quán xoá được.'], 403);
  $rid = (int)$p['repair_id'];
  db()->prepare('DELETE FROM repair_photos WHERE id = ?')->execute([$id]);
  shAudit((int)$u['id'], 'repair_photo_del', "sửa chữa #$rid, ảnh #$id");
  out(['ok' => true]);
}

/* Xoá hẳn một lần sửa: chỉ chủ — đây là sổ làm bằng chứng. */
case 'repair_del': {
  $u = shRequireManager();
  if ($u['role'] !== 'owner') out(['ok' => false, 'error' => 'Chỉ chủ quán xoá được — quản lý sửa lại nội dung là đủ.'], 403);
  $id = (int)inp('id', 0);
  $st = db()->prepare('SELECT device, fix_date FROM repairs WHERE id = ?');
  $st->execute([$id]);
  $r = $st->fetch();
  if (!$r) out(['ok' => false, 'error' => 'Không còn mục sửa chữa này.'], 404);
  db()->prepare('DELETE FROM repair_photos WHERE repair_id = ?')->execute([$id]);
  db()->prepare('DELETE FROM repairs WHERE id = ?')->execute([$id]);
  shAudit((int)$u['id'], 'repair_del', "#$id {$r['device']} · sửa {$r['fix_date']}");
  out(['ok' => true]);
}

/* ===== việc ngoài luồng (vô lược nước hoa, mặt nạ…) ===== */

/* Màn của quản lý cho một ngày: danh mục + mốc, ai có chấm công hôm đó (bao
   nhiêu giờ), đã ghi gì; kèm cộng dồn cả tháng của từng người. */
case 'side_list': {
  shRequireManager();
  $ngay = (string)inp('date', date('Y-m-d'));
  if (!shNgayHopLe($ngay)) $ngay = date('Y-m-d');
  $thang = substr($ngay, 0, 7);
  /* Giờ trong ngày: ca đã chấm ra + ca đang làm (tính tới bây giờ, chỉ để xem). */
  $st = db()->prepare('SELECT employee_id, SUM(CASE WHEN clock_out_at IS NOT NULL THEN clock_out_at - clock_in_at ELSE 0 END) xong,
                              SUM(CASE WHEN clock_out_at IS NULL THEN ? - clock_in_at ELSE 0 END) dang
                         FROM attendance WHERE work_date = ? GROUP BY employee_id');
  $st->execute([time(), $ngay]);
  $gio = [];
  foreach ($st->fetchAll() as $r) $gio[(int)$r['employee_id']] = ['xong' => round((int)$r['xong'] / 3600, 2), 'dang' => round(max(0, (int)$r['dang']) / 3600, 2)];
  $nv = [];
  foreach (db()->query("SELECT id, name, training FROM employees WHERE active = 1 AND role <> 'counter' ORDER BY name")->fetchAll() as $e) {
    $g = $gio[(int)$e['id']] ?? ['xong' => 0, 'dang' => 0];
    $nv[] = ['id' => (int)$e['id'], 'name' => $e['name'], 'training' => (int)$e['training'], 'hours' => $g['xong'], 'open' => $g['dang']];
  }
  $st = db()->prepare('SELECT j.*, e.name FROM side_jobs j JOIN employees e ON e.id = j.employee_id WHERE j.work_date = ? ORDER BY e.name, j.id');
  $st->execute([$ngay]);
  $hom = [];
  foreach ($st->fetchAll() as $j) {
    $g = shGioNgay((int)$j['employee_id'], $ngay);
    $hom[] = ['id' => (int)$j['id'], 'employee_id' => (int)$j['employee_id'], 'name' => $j['name'], 'product_id' => (int)$j['product_id'],
              'product' => $j['product'], 'unit' => $j['unit'], 'tier_n' => (int)$j['tier_n'], 'rate' => (float)$j['rate'], 'done' => (int)$j['done'],
              'hours' => round($g, 2), 'amount' => round($g * (float)$j['rate'], 1)];
  }
  $st = db()->prepare('SELECT DISTINCT j.employee_id, e.name FROM side_jobs j JOIN employees e ON e.id = j.employee_id WHERE j.work_date LIKE ? ORDER BY e.name');
  $st->execute([$thang . '-%']);
  $cong = [];
  foreach ($st->fetchAll() as $e) {
    $ds = shNgoaiLuongThang((int)$e['employee_id'], $thang);
    $gioNgay = array_column($ds, 'hours', 'date');          // một ngày làm hai sản phẩm vẫn chỉ tính giờ một lần
    $cong[] = ['employee_id' => (int)$e['employee_id'], 'name' => $e['name'], 'days' => count($gioNgay),
               'hours' => round(array_sum($gioNgay), 2), 'amount' => round(array_sum(array_column($ds, 'amount')), 1)];
  }
  out(['ok' => true, 'date' => $ngay, 'today' => date('Y-m-d'), 'products' => shSpNgoai(), 'staff' => $nv, 'jobs' => $hom, 'month' => $thang, 'month_sum' => $cong]);
}

/* Ghi (hoặc đổi) mốc một người đạt được trong ngày cho một sản phẩm. */
case 'side_save': {
  $u    = shRequireManager();
  $ngay = (string)inp('date', '');
  $eid  = (int)inp('employee_id', 0);
  $pid  = (int)inp('product_id', 0);
  $n    = (int)inp('tier_n', 0);
  if (!shNgayHopLe($ngay) || $ngay > date('Y-m-d')) out(['ok' => false, 'error' => 'Ngày chưa đúng (không ghi trước cho ngày mai).'], 400);
  $st = db()->prepare("SELECT name FROM employees WHERE id = ? AND role <> 'counter'");
  $st->execute([$eid]);
  $ten = $st->fetchColumn();
  if ($ten === false) out(['ok' => false, 'error' => 'Chọn nhân viên.'], 400);
  $sp = null;
  foreach (shSpNgoai() as $p) if ($p['id'] === $pid) $sp = $p;
  if (!$sp) out(['ok' => false, 'error' => 'Chọn sản phẩm.'], 400);
  $muc = null;
  foreach ($sp['tiers'] as $t) if ((int)$t['n'] === $n) $muc = $t;
  if (!$muc) out(['ok' => false, 'error' => 'Chọn mốc đạt được.'], 400);
  $lam = max(0, min(100000, (int)inp('done', 0)));
  $now = time();
  db()->prepare('INSERT INTO side_jobs (employee_id, work_date, product_id, product, unit, tier_n, rate, done, created_by, created_at, updated_at)
                 VALUES (?,?,?,?,?,?,?,?,?,?,?)
                 ON CONFLICT(employee_id, work_date, product_id) DO UPDATE SET product = excluded.product, unit = excluded.unit,
                   tier_n = excluded.tier_n, rate = excluded.rate, done = excluded.done, updated_at = excluded.updated_at')
      ->execute([$eid, $ngay, $pid, $sp['name'], $sp['unit'], $n, (float)$muc['k'], $lam, (int)$u['id'], $now, $now]);
  shAudit((int)$u['id'], 'side_save', "$ten · $ngay · {$sp['name']} mốc $n {$sp['unit']} (+{$muc['k']}k/giờ)");
  out(['ok' => true]);
}

case 'side_del': {
  $u  = shRequireManager();
  $id = (int)inp('id', 0);
  $st = db()->prepare('SELECT j.*, e.name FROM side_jobs j JOIN employees e ON e.id = j.employee_id WHERE j.id = ?');
  $st->execute([$id]);
  $j = $st->fetch();
  if (!$j) out(['ok' => false, 'error' => 'Dòng này không còn nữa.'], 404);
  db()->prepare('DELETE FROM side_jobs WHERE id = ?')->execute([$id]);
  shAudit((int)$u['id'], 'side_del', "{$j['name']} · {$j['work_date']} · {$j['product']} mốc {$j['tier_n']}");
  out(['ok' => true]);
}

/* Thêm / sửa một sản phẩm và bảng mốc. Đổi mốc chỉ áp cho lần ghi SAU —
   ngày đã ghi giữ mức cũ (đã chép vào side_jobs). */
case 'side_product_save': {
  $u   = shRequireManager();
  $id  = (int)inp('id', 0);
  $chu = function ($k, $n) { $v = inp($k, ''); return is_scalar($v) ? mb_substr(trim((string)$v), 0, $n) : ''; };
  $ten = $chu('name', 60);
  if ($ten === '') out(['ok' => false, 'error' => 'Chưa có tên sản phẩm.'], 400);
  $tiers = [];
  foreach ((is_array(inp('tiers')) ? inp('tiers') : []) as $t) {
    if (!is_array($t)) continue;
    $n = (int)($t['n'] ?? 0); $k = round((float)($t['k'] ?? 0), 1);
    if ($n > 0 && $k > 0) $tiers[$n] = ['n' => $n, 'k' => $k];
  }
  ksort($tiers);
  if (!$tiers) out(['ok' => false, 'error' => 'Cần ít nhất một mốc (số lượng và tiền cộng mỗi giờ).'], 400);
  $v = [$ten, $chu('unit', 20) ?: 'cái', $chu('sub_unit', 20), max(0, min(10000, (int)inp('per', 0))),
        json_encode(array_values($tiers)), inp('active') === null ? 1 : (int)(bool)inp('active')];
  if ($id > 0) {
    db()->prepare('UPDATE side_products SET name = ?, unit = ?, sub_unit = ?, per = ?, tiers = ?, active = ? WHERE id = ?')->execute(array_merge($v, [$id]));
  } else {
    $pos = (int)db()->query('SELECT COALESCE(MAX(pos), -1) + 1 FROM side_products')->fetchColumn();
    db()->prepare('INSERT INTO side_products (name, unit, sub_unit, per, tiers, active, pos, created_at) VALUES (?,?,?,?,?,?,?,?)')
        ->execute(array_merge($v, [$pos, time()]));
    $id = (int)db()->lastInsertId();
  }
  shAudit((int)$u['id'], 'side_product_save', $ten . ': ' . implode(', ', array_map(function ($t) { return "{$t['n']}→{$t['k']}k"; }, $tiers)));
  out(['ok' => true, 'id' => $id]);
}

/* ===== bảng lương ===== */

/* Bảng lương một người một tháng. Mỗi khoản là một dòng, cộng lại ra tổng.

   Dòng nào lấy giá trị từ giờ công (source='hours') thì giá trị được tính
   lại mỗi lần mở — nhân viên chấm thêm ca là lương tự đổi theo, không phải
   nhớ vào sửa tay. */
case 'payroll_get': {
  shRequireManager();
  $eid   = (int)inp('employee_id', 0);
  $month = preg_match('/^\d{4}-(0[1-9]|1[0-2])$/', (string)inp('month', ''))
         ? (string)inp('month') : date('Y-m');
  if (!$eid) out(['ok' => false, 'error' => 'Chưa chọn nhân viên.'], 400);
  $d = shBangLuong($eid, $month, inp('department_id') !== null ? (int)inp('department_id') : null);
  $d['published'] = shLuongDaGui($eid, $month);
  $st = db()->prepare('SELECT active FROM employees WHERE id = ?');
  $st->execute([$eid]);
  $d['nghi'] = (int)$st->fetchColumn() ? 0 : 1;      // đã nghỉ: không đăng nhập được, gửi ảnh qua Zalo
  out($d);
}

/* Bảng tổng lương cả nhóm một tháng: mỗi người một dòng, tách lương giờ /
   thâm niên / chuyên cần / khoản khác, kèm đã gửi chưa và ca còn lỗi. Dùng
   đúng hàm của bảng từng người nên hai nơi không bao giờ lệch số. */
case 'payroll_summary': {
  shRequireManager();
  $month = preg_match('/^\d{4}-(0[1-9]|1[0-2])$/', (string)inp('month', '')) ? (string)inp('month') : date('Y-m');
  $st = db()->prepare("SELECT id, name, role, active, training, start_date, train_end, level_hold FROM employees
                        WHERE role <> 'counter'
                          AND (active = 1 OR id IN (SELECT employee_id FROM payroll_items WHERE month = ?)
                               OR id IN (SELECT employee_id FROM attendance WHERE work_date LIKE ? AND clock_out_at > clock_in_at))
                        ORDER BY active DESC, name");
  $st->execute([$month, $month . '-%']);
  $gui = [];
  $g = db()->prepare('SELECT employee_id, sig, total, published_at, seen_at FROM payroll_published WHERE month = ?');
  $g->execute([$month]);
  foreach ($g->fetchAll() as $r) $gui[(int)$r['employee_id']] = $r;
  $cuoi = date('Y-m-t', strtotime($month . '-01'));
  $rows = []; $tong = ['hours' => 0.0, 'gio' => 0.0, 'tn' => 0.0, 'cc' => 0.0, 'khac' => 0.0, 'total' => 0.0];
  foreach ($st->fetchAll() as $e) {
    $id = (int)$e['id'];
    $du = shBangLuongDu($id, $month);
    $r  = ['id' => $id, 'name' => $e['name'], 'active' => (int)$e['active'], 'training' => (int)$e['training'],
           'level' => shLevelNgay($e, $cuoi), 'hours' => 0.0, 'gio' => 0.0, 'tn' => 0.0, 'cc' => 0.0, 'khac' => 0.0,
           'cc_dat' => null, 'total' => $du['total'], 'ca_loi' => count(shCaCanXem($id, $month)), 'sent' => null];
    foreach ($du['sheets'] as $b) {
      $r['hours'] = max($r['hours'], (float)$b['hours']);
      foreach ($b['rows'] as $x) {
        /* Đang đào tạo / chưa chính thức thì chưa xét chuyên cần — để trống,
           đừng ghi "không đạt". */
        if ($x['source'] === 'cc') { $r['cc'] += $x['amount']; if (!$r['training'] && $r['level'] >= 0) $r['cc_dat'] = $x['qty'] > 0; }
        elseif ($x['source'] === 'tn' || ($x['source'] === 'hours' && mb_stripos($x['label'], 'thâm niên') === 0)) $r['tn'] += $x['amount'];
        elseif ($x['source'] === 'hours') $r['gio'] += $x['amount'];
        else $r['khac'] += $x['amount'];
      }
    }
    if (isset($gui[$id]))
      $r['sent'] = ['at' => (int)$gui[$id]['published_at'], 'seen' => (int)$gui[$id]['seen_at'] > 0,
                    'changed' => shLuongDau($du) !== $gui[$id]['sig']];
    /* Chủ / quản lý không đứng ca, người đã nghỉ: bảng trắng trơn thì khỏi
       hiện cho rối. */
    if (($e['role'] !== 'staff' || !(int)$e['active']) && abs($r['total']) < 0.05 && $r['hours'] <= 0 && !$r['sent']) continue;
    foreach ($tong as $k => $_) $tong[$k] += $r[$k];
    foreach (['gio', 'tn', 'cc', 'khac', 'total'] as $k) $r[$k] = round($r[$k], 1);
    $rows[] = $r;
  }
  foreach ($tong as $k => $v) $tong[$k] = round($v, $k === 'hours' ? 2 : 1);
  out(['ok' => true, 'month' => $month, 'rows' => $rows, 'sum' => $tong]);
}

/* Chép nguyên các khoản của tháng trước sang tháng này.

   Bảng lương mỗi người mỗi khác và tháng nào cũng gần giống tháng trước,
   nên gõ lại từ đầu mỗi tháng là việc thừa. Chép cả tên khoản lẫn hệ số,
   riêng giá trị của khoản tự điền thì để trống — số tiền thưởng tháng
   trước mà chép sang là sai lặng lẽ, nguy hiểm hơn bỏ trống. */
case 'payroll_copy': {
  $u     = shRequireManager();
  $eid   = (int)inp('employee_id', 0);
  $month = preg_match('/^\d{4}-(0[1-9]|1[0-2])$/', (string)inp('month', ''))
         ? (string)inp('month') : date('Y-m');
  if (!$eid) out(['ok' => false, 'error' => 'Chưa chọn nhân viên.'], 400);
  $st = db()->prepare('SELECT 1 FROM employees WHERE id = ?');
  $st->execute([$eid]);
  if (!$st->fetchColumn()) out(['ok' => false, 'error' => 'Không có nhân viên này.'], 404);

  $truoc = date('Y-m', strtotime($month . '-01 -1 month'));

  /* Chép trong phạm vi ĐÚNG bảng đang mở. Người làm hai bên có hai bảng
     riêng; chép cả cụm sang thì bảng bên kia cũng bị thay, mà lúc đó người
     dùng đang nhìn bảng này nên không thấy gì cả. */
  $bp = inp('department_id') !== null ? (int)inp('department_id') : null;

  if ($bp === null) {
    $st = db()->prepare('SELECT * FROM payroll_items WHERE employee_id = ? AND month = ?
                          ORDER BY sort, id');
    $st->execute([$eid, $truoc]);
  } else {
    $st = db()->prepare('SELECT * FROM payroll_items
                          WHERE employee_id = ? AND month = ? AND department_id = ?
                          ORDER BY sort, id');
    $st->execute([$eid, $truoc, $bp]);
  }
  $nguon = $st->fetchAll();
  if (!$nguon) out(['ok' => false, 'error' => 'Tháng ' . $truoc . ' chưa có bảng lương nào để chép.'], 404);

  /* Tháng trước còn dòng thâm niên gõ tay mà nay đã theo hợp đồng (hoặc ngược
     lại): chép y nguyên là mất chuyên cần, thâm niên tính theo mức cũ. */
  $st = db()->prepare('SELECT seniority, training, start_date FROM employees WHERE id = ?');
  $st->execute([$eid]);
  $nv = $st->fetch();
  $hdMoi = $nv['start_date'] !== '' || (int)$nv['training'];
  $nguon = shBoDongTrung($nguon, (bool)$hdMoi);
  $coTn = $coCc = false; $sortMax = 0;
  foreach ($nguon as $k => $r) {
    if ($hdMoi && shLaThamNienTay($r)) { $nguon[$k]['source'] = 'tn'; $nguon[$k]['rate'] = 0; }
    if (!$hdMoi && $r['source'] === 'tn') { $nguon[$k]['source'] = 'hours'; $nguon[$k]['rate'] = (float)$nv['seniority']; }
    if (!$hdMoi && $r['source'] === 'cc') { unset($nguon[$k]); continue; }
    if ($nguon[$k]['source'] === 'tn') $coTn = true;
    if ($nguon[$k]['source'] === 'cc') $coCc = true;
    $sortMax = max($sortMax, (int)$r['sort']);
  }
  if ($hdMoi && ($bp === null || $bp === 0)) {
    $dongMoi = ['department_id' => 0, 'rate' => 0, 'note' => ''];
    if (!$coTn) $nguon[] = ['label' => 'Thâm niên', 'source' => 'tn', 'sort' => ++$sortMax] + $dongMoi;
    if (!$coCc) $nguon[] = ['label' => 'Chuyên cần', 'source' => 'cc', 'sort' => ++$sortMax] + $dongMoi;
  }

  db()->beginTransaction();
  if ($bp === null) {
    db()->prepare('DELETE FROM payroll_items WHERE employee_id = ? AND month = ?')
        ->execute([$eid, $month]);
  } else {
    db()->prepare('DELETE FROM payroll_items
                    WHERE employee_id = ? AND month = ? AND department_id = ?')
        ->execute([$eid, $month, $bp]);
  }

  $ins = db()->prepare('INSERT INTO payroll_items
      (employee_id, month, label, source, department_id, qty, rate, note, sort, created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?)');
  $now = time();
  foreach ($nguon as $r) {
    $ins->execute([$eid, $month, $r['label'], $r['source'], (int)$r['department_id'],
                   $r['source'] === 'cc' ? -1 : 0,  // giá trị luôn về 0 (chuyên cần về tự động)
                   (float)$r['rate'], (string)$r['note'], (int)$r['sort'], $now]);
  }

  db()->commit();
  shAudit((int)$u['id'], 'payroll_copy', "nv$eid $truoc → $month");
  out(['ok' => true, 'count' => count($nguon), 'from' => $truoc]);
}

/* Thêm một dòng trống vào cuối bảng — "thêm dòng" như trong Excel. */
case 'payroll_add': {
  $u     = shRequireManager();
  $eid   = (int)inp('employee_id', 0);
  $month = preg_match('/^\d{4}-(0[1-9]|1[0-2])$/', (string)inp('month', ''))
         ? (string)inp('month') : date('Y-m');
  if (!$eid) out(['ok' => false, 'error' => 'Chưa chọn nhân viên.'], 400);
  $st = db()->prepare('SELECT 1 FROM employees WHERE id = ?');
  $st->execute([$eid]);
  if (!$st->fetchColumn()) out(['ok' => false, 'error' => 'Không có nhân viên này.'], 404);

  $st = db()->prepare('SELECT COALESCE(MAX(sort), 0) + 1 FROM payroll_items
                        WHERE employee_id = ? AND month = ?');
  $st->execute([$eid, $month]);
  $sort = (int)$st->fetchColumn();

  $source = inp('source') === 'hours' ? 'hours' : 'manual';
  /* Dòng theo giờ công phải nói rõ lấy giờ của bên nào; 0 = tổng cả tháng.
     Hệ số lấy sẵn của bên đó, đỡ phải gõ lại con số đã khai ở bảng công. */
  /* Dòng nào cũng thuộc về bảng đang mở — kể cả khoản thưởng gõ tay, vì
     thưởng của bên gym thì phải nằm trong bảng lương bên gym. */
  $bp = (int)inp('department_id', 0);
  $he = ($source === 'hours' && $bp > 0) ? shRate($eid, $bp) : 0.0;

  $ten = trim((string)inp('label', ''));
  if ($ten === '') {
    if ($source !== 'hours') {
      $ten = 'Khoản mới';
    } elseif ($bp > 0) {
      $st2 = db()->prepare('SELECT name FROM departments WHERE id = ?');
      $st2->execute([$bp]);
      $ten = 'Lương cứng · ' . ($st2->fetchColumn() ?: 'bộ phận');
    } elseif ($bp === -1) {
      $ten = 'Lương cứng · chưa ghi bộ phận';
    } else {
      $ten = 'Lương cứng';
    }
  }

  db()->prepare('INSERT INTO payroll_items
      (employee_id, month, label, source, department_id, qty, rate, note, sort, created_at)
      VALUES (?,?,?,?,?,0,?,"",?,?)')
    ->execute([$eid, $month, $ten, $source, $bp, $he, $sort, time()]);

  shAudit((int)$u['id'], 'payroll_add', "nv$eid $month");
  out(['ok' => true, 'id' => (int)db()->lastInsertId()]);
}

/* Sửa một ô trong bảng: tên khoản, giá trị, hoặc hệ số. */
case 'payroll_save': {
  $u  = shRequireManager();
  $id = (int)inp('id', 0);
  if (!$id) out(['ok' => false, 'error' => 'Thiếu dòng cần sửa.'], 400);

  db()->beginTransaction();
  $st = db()->prepare('SELECT * FROM payroll_items WHERE id = ?');
  $st->execute([$id]);
  $cu = $st->fetch();
  if (!$cu) out(['ok' => false, 'error' => 'Dòng này không còn nữa.'], 404);

  $label = inp('label') !== null
         ? mb_substr(trim((string)inp('label')), 0, 60) : $cu['label'];
  if ($label === '') $label = $cu['label'];

  /* Dòng lấy giá trị từ giờ công thì không cho sửa giá trị — sửa cũng vô
     ích, lần mở sau nó lại tính lại từ chấm công. */
  $qty  = in_array($cu['source'], ['hours', 'tn', 'nl'], true)
        ? (float)$cu['qty']
        : (inp('qty') !== null ? (float)inp('qty') : (float)$cu['qty']);
  /* Chuyên cần: giá trị chỉ là -1 (tự động) / 1 (đạt) / 0 (không đạt). */
  if ($cu['source'] === 'cc') $qty = $qty < 0 ? -1.0 : ($qty > 0 ? 1.0 : 0.0);
  /* Thâm niên / chuyên cần lấy mức theo Level — không gõ tay. */
  $rate = in_array($cu['source'], ['tn', 'cc', 'nl'], true) ? 0.0
        : (inp('rate') !== null ? (float)inp('rate') : (float)$cu['rate']);
  $note = inp('note') !== null
        ? mb_substr(trim((string)inp('note')), 0, 200) : (string)$cu['note'];

  db()->prepare('UPDATE payroll_items SET label = ?, qty = ?, rate = ?, note = ? WHERE id = ?')
      ->execute([$label, $qty, $rate, $note, $id]);

  shAudit((int)$u['id'], 'payroll_save', "#$id $label");
  db()->commit();
  out(['ok' => true]);
}

case 'payroll_del': {
  $u  = shRequireManager();
  $id = (int)inp('id', 0);
  $st = db()->prepare('SELECT * FROM payroll_items WHERE id = ?');
  $st->execute([$id]);
  $r = $st->fetch();
  db()->prepare('DELETE FROM payroll_items WHERE id = ?')->execute([$id]);
  /* Dòng tự tính có thể còn dòng trùng đang bị ẩn (shBoDongTrung) — xoá một
     dòng thì dòng kia hiện ra, bấm xoá mà như không xoá. */
  if ($r && in_array($r['source'], ['tn', 'cc', 'nl'], true))
    db()->prepare("DELETE FROM payroll_items WHERE employee_id = ? AND month = ?
                    AND (source = ? OR (? = 'tn' AND source = 'hours' AND label = 'Thâm niên' AND department_id = 0 AND note = ''))")
        ->execute([(int)$r['employee_id'], $r['month'], $r['source'], $r['source']]);
  shAudit((int)$u['id'], 'payroll_del', "#$id" . ($r ? ' ' . $r['label'] . ' ' . $r['month'] : ''));
  out(['ok' => true]);
}

/* ===== danh mục ===== */

case 'departments': {
  shRequireUser();
  out(['ok' => true, 'rows' => db()->query('SELECT * FROM departments ORDER BY sort, name')->fetchAll()]);
}

case 'shifts': {
  shRequireUser();
  out(['ok' => true, 'rows' => db()->query('SELECT * FROM shifts WHERE active = 1 ORDER BY sort')->fetchAll()]);
}

case 'employees': {
  shRequireManager();
  $rows = db()->query('SELECT id, name, phone, role, rate, seniority, active, created_at,
                              training, start_date, train_end, level_hold FROM employees
                        WHERE deleted = 0 ORDER BY active DESC, name')->fetchAll();
  $bac = shBacLuong(); $homNay = shToday();

  /* Bộ phận của từng người, lấy một lượt rồi ghép — hỏi riêng cho mỗi
     người thì mười lăm người là mười lăm lượt hỏi cơ sở dữ liệu. */
  $theoNguoi = [];
  foreach (db()->query('SELECT * FROM employee_departments')->fetchAll() as $r)
    $theoNguoi[(int)$r['employee_id']][] = (int)$r['department_id'];

  $soMay = [];
  foreach (db()->query('SELECT employee_id, COUNT(*) n FROM sessions GROUP BY employee_id')->fetchAll() as $r)
    $soMay[(int)$r['employee_id']] = (int)$r['n'];

  foreach ($rows as &$r) {
    $r['id']     = (int)$r['id'];
    $r['devices'] = $soMay[(int)$r['id']] ?? 0;
    $r['active'] = (int)$r['active'];
    $r['rate']   = (float)$r['rate'];
    $r['seniority']  = (float)$r['seniority'];
    $r['created_at'] = (int)$r['created_at'];
    $r['training']   = (int)$r['training'];
    $r['level_hold'] = (int)$r['level_hold'];
    /* Level hôm nay + mức tiền + ngày lên Level kế, để màn Nhân viên khỏi
       phải tự tính lại bảng Level. */
    $lv = shLevelNgay($r, $homNay);
    $r['level']      = $lv;
    $r['level_tn']   = $lv >= 0 && isset($bac[$lv]) ? $bac[$lv]['tn'] : 0;
    $r['level_cc']   = $lv >= 0 && isset($bac[$lv]) ? $bac[$lv]['cc'] : 0;
    $r['level_next'] = shNgayLenLevel($r, $homNay);
    $r['months']     = shSoThangTron($r['start_date'], $homNay);
    $r['buoi_dao_tao'] = shBuoiDaoTao($r);
    $r['departments'] = $theoNguoi[$r['id']] ?? [];
  }
  unset($r);
  out(['ok' => true, 'rows' => $rows]);
}

/* Thêm người mới hoặc sửa người cũ. PIN chỉ đặt được, không đọc lại được. */
/* Cho nhân viên xem bảng lương tháng này trong app. all = cả nhóm: mọi
   người còn làm có bảng lương tháng đó khác 0. */
case 'payroll_publish': {
  $u     = shRequireManager();
  $month = preg_match('/^\d{4}-(0[1-9]|1[0-2])$/', (string)inp('month', '')) ? (string)inp('month') : '';
  if ($month === '') out(['ok' => false, 'error' => 'Thiếu tháng.'], 400);
  if (inp('all')) {
    $st = db()->prepare("SELECT DISTINCT e.id FROM employees e JOIN payroll_items p ON p.employee_id = e.id
                          WHERE p.month = ? AND e.active = 1 AND e.role <> 'counter'");
    $st->execute([$month]);
    $ds = array_map('intval', $st->fetchAll(PDO::FETCH_COLUMN));
  } else {
    $ds = [(int)inp('employee_id', 0)];
    $st = db()->prepare("SELECT 1 FROM employees WHERE id = ? AND role <> 'counter'");
    $st->execute([$ds[0]]);
    if (!$st->fetchColumn()) out(['ok' => false, 'error' => 'Không có nhân viên này.'], 404);
  }
  $ghi = db()->prepare('INSERT INTO payroll_published (employee_id, month, data, total, sig, published_at, published_by, seen_at)
                        VALUES (?,?,?,?,?,?,?,0)
                        ON CONFLICT(employee_id, month) DO UPDATE SET data = excluded.data, total = excluded.total,
                          sig = excluded.sig, published_at = excluded.published_at, published_by = excluded.published_by, seen_at = 0');
  $n = 0;
  foreach ($ds as $eid) {
    $du = shBangLuongDu($eid, $month);
    if (inp('all') && abs($du['total']) < 0.05) continue;     // gửi cả nhóm: bỏ qua bảng trắng
    $ghi->execute([$eid, $month, json_encode($du, JSON_UNESCAPED_UNICODE), $du['total'], shLuongDau($du), time(), (int)$u['id']]);
    $n++;
  }
  shAudit((int)$u['id'], 'payroll_publish', ($n === 1 && !inp('all') ? "nv{$ds[0]}" : "$n người") . " $month");
  out(['ok' => true, 'count' => $n]);
}

case 'payroll_unpublish': {
  $u = shRequireManager();
  db()->prepare('DELETE FROM payroll_published WHERE employee_id = ? AND month = ?')
      ->execute([(int)inp('employee_id', 0), (string)inp('month', '')]);
  shAudit((int)$u['id'], 'payroll_unpublish', 'nv' . (int)inp('employee_id', 0) . ' ' . (string)inp('month', ''));
  out(['ok' => true]);
}

/* Trạng thái gửi của cả tháng — để dãy tên nhân viên đánh dấu ai đã gửi. */
case 'payroll_status': {
  shRequireManager();
  $st = db()->prepare('SELECT employee_id, seen_at FROM payroll_published WHERE month = ?');
  $st->execute([(string)inp('month', '')]);
  $kq = [];
  foreach ($st->fetchAll() as $r) $kq[(int)$r['employee_id']] = (int)$r['seen_at'] > 0 ? 'seen' : 'sent';
  /* Người đã nghỉ mà tháng này còn giờ công — vẫn phải trả nên vẫn có tên. */
  $st = db()->prepare("SELECT id, name FROM employees
                        WHERE active = 0 AND role <> 'counter'
                          AND id IN (SELECT employee_id FROM attendance WHERE work_date LIKE ? AND clock_out_at > clock_in_at)
                        ORDER BY name");
  $st->execute([(string)inp('month', '') . '-%']);
  $nghi = array_map(function ($r) { return ['id' => (int)$r['id'], 'name' => $r['name']]; }, $st->fetchAll());
  out(['ok' => true, 'status' => (object)$kq, 'nghi' => $nghi]);
}

/* "Lương của tôi": chỉ đọc bảng chủ đã gửi, và chỉ của chính mình. */
case 'my_payslips': {
  $u  = shRequireUser();
  $st = db()->prepare('SELECT month, total, published_at, seen_at FROM payroll_published WHERE employee_id = ? ORDER BY month DESC');
  $st->execute([(int)$u['id']]);
  out(['ok' => true, 'rows' => array_map(function ($r) {
    return ['month' => $r['month'], 'total' => (float)$r['total'], 'at' => (int)$r['published_at'], 'seen' => (int)$r['seen_at'] > 0];
  }, $st->fetchAll())]);
}

case 'my_payslip': {
  $u  = shRequireUser();
  $st = db()->prepare('SELECT data, published_at FROM payroll_published WHERE employee_id = ? AND month = ?');
  $st->execute([(int)$u['id'], (string)inp('month', '')]);
  $r = $st->fetch();
  if (!$r) out(['ok' => false, 'error' => 'Tháng này chưa có bảng lương.'], 404);
  db()->prepare('UPDATE payroll_published SET seen_at = ? WHERE employee_id = ? AND month = ? AND seen_at = 0')
      ->execute([time(), (int)$u['id'], (string)inp('month', '')]);
  out(['ok' => true, 'at' => (int)$r['published_at'], 'month' => (string)inp('month', '')] + json_decode($r['data'], true));
}

/* Chuyển nhân viên đào tạo sang chính thức: ngày chính thức = mốc tính
   Level; từ ngày đó giờ công mới tính thù lao. */
case 'employee_official': {
  $u  = shRequireManager();
  $id = (int)inp('id', 0);
  $ngay = preg_match('/^\d{4}-\d{2}-\d{2}$/', (string)inp('date', '')) ? (string)inp('date') : shToday();
  db()->beginTransaction();
  $st = db()->prepare('SELECT id, name, training FROM employees WHERE id = ? AND deleted = 0');
  $st->execute([$id]);
  $e = $st->fetch();
  if (!$e) out(['ok' => false, 'error' => 'Không còn nhân viên này.'], 404);
  db()->prepare("UPDATE employees SET training = 0, start_date = ?, train_end = ? WHERE id = ?")
      ->execute([$ngay, $ngay, $id]);
  shDungThuongTuDong($id);
  shAudit((int)$u['id'], 'employee_official', $e['name'] . ' từ ' . $ngay);
  db()->commit();
  out(['ok' => true, 'date' => $ngay]);
}

/* Bảng Level (thâm niên + chuyên cần) và điều kiện chuyên cần. */
case 'luong_level_save': {
  $u = shRequireManager();
  $ds = inp('levels');
  if (!is_array($ds) || !$ds || count($ds) > 8) out(['ok' => false, 'error' => 'Bảng Level không hợp lệ.'], 400);
  $ra = [];
  foreach ($ds as $r) {
    if (!is_array($r)) continue;
    $ra[] = ['m' => max(0, min(120, (int)($r['m'] ?? 0))), 'tn' => max(0, (float)($r['tn'] ?? 0)), 'cc' => max(0, (float)($r['cc'] ?? 0))];
  }
  usort($ra, function ($a, $b) { return $a['m'] <=> $b['m']; });
  if (!$ra || $ra[0]['m'] !== 0) out(['ok' => false, 'error' => 'Level 0 phải bắt đầu từ tháng 0.'], 400);
  shSetSetting('luong_level', json_encode($ra));
  if (inp('cc_buoi') !== null) shSetSetting('cc_min_buoi', (string)max(0, min(62, (int)inp('cc_buoi'))));
  if (inp('cc_tre')  !== null) shSetSetting('cc_max_tre',  (string)max(0, min(31, (int)inp('cc_tre'))));
  if (inp('cc_phut') !== null) shSetSetting('cc_max_phut', (string)max(0, min(240, (int)inp('cc_phut'))));
  if (inp('cc_du')   !== null) shSetSetting('cc_du_phut',  (string)max(0, min(60, (int)inp('cc_du'))));
  shAudit((int)$u['id'], 'luong_level_save', json_encode($ra));
  out(['ok' => true]);
}

case 'luong_level_get': {
  shRequireManager();
  out(['ok' => true, 'levels' => shBacLuong(), 'cc' => shDieuKienCC()]);   // cc: buoi, tre, phut, du
}

case 'employee_save': {
  $u    = shRequireManager();
  $id   = inp('id') !== null ? (int)inp('id') : 0;
  $name = trim((string)inp('name', ''));
  $phone= shPhone((string)inp('phone', ''));
  /* 'counter' = tài khoản máy tính ở quầy: bán hàng, nhận / chốt ca giúp
     nhân viên đang trong ca, nhưng không chấm công, không có lương. */
  $role = in_array(inp('role'), ['staff', 'manager', 'owner', 'counter'], true) ? (string)inp('role') : null;
  $pin  = shPass((string)inp('password', inp('pin', '')));
  $laChu = $u['role'] === 'owner';

  /* Tài khoản đang sửa. Không gửi vai trò thì GIỮ vai trò cũ — trước đây
     mặc định về 'staff', nên một lần lưu thiếu trường là chủ tự hạ mình
     thành nhân viên và mất hết quyền. */
  $cu = null;
  db()->beginTransaction();
  if ($id > 0) {
    $st = db()->prepare('SELECT id, role, active, rate FROM employees WHERE id = ? AND deleted = 0');
    $st->execute([$id]);
    $cu = $st->fetch();
    if (!$cu) out(['ok' => false, 'error' => 'Không còn nhân viên này.'], 404);
  }
  if ($role === null) $role = $cu ? $cu['role'] : 'staff';
  $active = $cu ? (int)(bool)inp('active', $cu['active']) : 1;

  /* Chỉ chủ mới đụng được tài khoản chủ / quản lý và trao hai vai đó. Không
     chặn thì quản lý tự nâng mình lên chủ, hoặc đổi số + mật khẩu của chủ
     rồi đăng nhập thay. */
  if (!$laChu && (in_array($role, ['owner', 'manager'], true) || ($cu && in_array($cu['role'], ['owner', 'manager'], true)))
      && !($cu && (int)$cu['id'] === (int)$u['id'] && $role === $cu['role']))
    out(['ok' => false, 'error' => 'Chỉ chủ mới sửa được tài khoản chủ / quản lý.'], 403);
  if ($cu && (int)$cu['id'] === (int)$u['id'] && $role !== $cu['role'])
    out(['ok' => false, 'error' => 'Không tự đổi vai trò của chính mình được — nhờ chủ khác đổi.'], 400);

  /* Luôn còn ít nhất một chủ đang hoạt động. */
  if ($cu && $cu['role'] === 'owner' && ($role !== 'owner' || !$active)) {
    $st = db()->prepare("SELECT COUNT(*) FROM employees WHERE role = 'owner' AND active = 1 AND id <> ?");
    $st->execute([$id]);
    if ((int)$st->fetchColumn() === 0) out(['ok' => false, 'error' => 'Đây là chủ duy nhất — không hạ vai trò hay tắt được.'], 400);
  }

  if ($name === '')  out(['ok' => false, 'error' => 'Chưa nhập tên.'], 400);
  if ($phone === '') out(['ok' => false, 'error' => 'Chưa nhập số điện thoại.'], 400);
  if ($pin !== '' && mb_strlen($pin) < SH_MIN_PASSWORD)
    out(['ok' => false, 'error' => 'Mật khẩu phải từ ' . SH_MIN_PASSWORD . ' ký tự trở lên.'], 400);

  try {
    if ($id > 0) {
      db()->prepare('UPDATE employees SET name = ?, phone = ?, role = ?, active = ? WHERE id = ?')
          ->execute([$name, $phone, $role, $active, $id]);
      /* Đổi vai trò hay tắt tài khoản thì phiên cũ phải đăng nhập lại,
         không thì quyền cũ còn sống tới khi phiên hết hạn. */
      if ($role !== $cu['role'] || !$active)
        db()->prepare('DELETE FROM sessions WHERE employee_id = ?')->execute([$id]);
      /* Đặt lại mật khẩu thường là vì mất điện thoại hoặc lộ mật khẩu — để
         máy cũ vẫn vào được thì đặt lại cũng bằng thừa. Máy quầy thì không
         đá: chỉ có một máy, văng ra là cả quầy đứng chờ. */
      elseif ($pin !== '' && $role !== 'counter')
        db()->prepare('DELETE FROM sessions WHERE employee_id = ? AND token_hash <> ?')->execute([$id, $u['token_hash']]);
      /* Vừa tắt "Còn đang làm": bỏ lịch từ mai, như lúc xoá. Không bỏ thì tên
         vẫn chiếm chỗ trên lịch, máy tưởng ca đó đã đủ người. */
      if (!$active && (int)$cu['active']) shBoLichTuongLai($id);
      if (inp('rate') !== null)
        db()->prepare('UPDATE employees SET rate = ? WHERE id = ?')
            ->execute([max(0.0, (float)inp('rate')), $id]);
      if (inp('seniority') !== null) shDatThamNien($id, max(0.0, (float)inp('seniority')));
      shLuuHopDong($id, (int)$u['id']);
      if ($pin !== '')
        db()->prepare('UPDATE employees SET pin_hash = ? WHERE id = ?')->execute([shMakePin($pin), $id]);
    } else {
      if ($pin === '') out(['ok' => false, 'error' => 'Người mới thì phải đặt mật khẩu.'], 400);
      db()->prepare('INSERT INTO employees (name, phone, pin_hash, role, active, created_at, rate, seniority)
                     VALUES (?,?,?,?,1,?,?,?)')
          ->execute([$name, $phone, shMakePin($pin), $role, time(),
                     max(0.0, (float)inp('rate', 0)), max(0.0, (float)inp('seniority', 0))]);
      $id = (int)db()->lastInsertId();
      shLuuHopDong($id, (int)$u['id']);
    }
  } catch (PDOException $e) {
    if (str_contains($e->getMessage(), 'UNIQUE'))
      out(['ok' => false, 'error' => 'Số điện thoại này đã có người dùng.'], 409);
    throw $e;
  }

  /* Gán bộ phận: xoá hết rồi ghi lại cho gọn, danh sách chỉ vài dòng. */
  if (is_array(inp('departments'))) {
    db()->prepare('DELETE FROM employee_departments WHERE employee_id = ?')->execute([$id]);
    $ins = db()->prepare('INSERT OR IGNORE INTO employee_departments VALUES (?,?)');
    foreach (inp('departments') as $d) $ins->execute([$id, (int)$d]);
  }

  shAudit((int)$u['id'], 'employee_save', "#$id $name");
  db()->commit();
  /* Trả lại số đã CHUẨN HOÁ, không phải số quản lý gõ. Giao diện đọc ngược
     cho họ xem, để lúc nhân viên báo "vào không được" thì đối chiếu được
     ngay chứ không phải đoán. */
  out(['ok' => true, 'id' => $id, 'phone' => $phone,
       'bang_cu' => $cu && inp('rate') !== null && abs((float)$cu['rate'] - max(0.0, (float)inp('rate'))) > 0.0001 ? shDongGiaCu($id) : []]);
}

/* Thiết bị đang đăng nhập của một tài khoản. Tài khoản chủ / quản lý thì
   chỉ chủ xem được (cùng luật với sửa tài khoản). */
case 'sessions_list':
case 'session_kick': {
  $u   = shRequireManager();
  $eid = (int)inp('employee_id', 0);
  $st  = db()->prepare('SELECT id, role FROM employees WHERE id = ?');
  $st->execute([$eid]);
  $e = $st->fetch();
  if (!$e) out(['ok' => false, 'error' => 'Không có nhân viên này.'], 404);
  if (in_array($e['role'], ['owner', 'manager'], true) && $u['role'] !== 'owner' && (int)$e['id'] !== (int)$u['id'])
    out(['ok' => false, 'error' => 'Chỉ chủ mới xem được thiết bị của chủ / quản lý.'], 403);

  if ($action === 'session_kick') {
    if (inp('sid') === 'all') {     /* đá hết, trừ chính máy đang bấm */
      $st = db()->prepare('DELETE FROM sessions WHERE employee_id = ? AND token_hash <> ?');
      $st->execute([$eid, $u['token_hash']]);
      shAudit((int)$u['id'], 'session_kick', "nv$eid tất cả thiết bị");
      out(['ok' => true, 'removed' => $st->rowCount()]);
    }
    $sid = preg_replace('/[^0-9a-f]/', '', (string)inp('sid', ''));
    if (strlen($sid) !== 16) out(['ok' => false, 'error' => 'Thiếu mã thiết bị.'], 400);
    if (str_starts_with($u['token_hash'], $sid)) out(['ok' => false, 'error' => 'Đây là chính máy bạn đang dùng — bấm Đăng xuất thay vì vậy.'], 400);
    $st = db()->prepare('DELETE FROM sessions WHERE employee_id = ? AND substr(token_hash, 1, 16) = ?');
    $st->execute([$eid, $sid]);
    shAudit((int)$u['id'], 'session_kick', "nv$eid thiết bị $sid");
    out(['ok' => true, 'removed' => $st->rowCount()]);
  }

  $st = db()->prepare('SELECT token_hash, created_at, last_seen, user_agent, ip, via FROM sessions
                        WHERE employee_id = ? ORDER BY last_seen DESC');
  $st->execute([$eid]);
  out(['ok' => true, 'rows' => array_map(function ($r) use ($u) {
    return ['sid' => substr($r['token_hash'], 0, 16), 'created_at' => (int)$r['created_at'], 'last_seen' => (int)$r['last_seen'],
            'ua' => (string)$r['user_agent'], 'ip' => (string)$r['ip'], 'via' => (string)$r['via'],
            'me' => $r['token_hash'] === $u['token_hash']];
  }, $st->fetchAll())]);
}

/* Xoá nhân viên. Người chưa có chút dữ liệu nào (tạo nhầm, tạo thử) thì
   xoá hẳn. Người đã chấm công, bán hàng, có bảng lương… thì không xoá dòng
   đi được — bảng công, biên bản chốt ca, lịch sử bán còn trỏ tới tên họ —
   nên ẩn khỏi danh sách (deleted = 1), khoá đăng nhập và nhả số điện thoại
   ra để dùng cho người khác. */
case 'employee_del': {
  $u  = shRequireManager();
  $id = (int)inp('id', 0);
  $st = db()->prepare('SELECT id, name, role FROM employees WHERE id = ? AND deleted = 0');
  $st->execute([$id]);
  $e = $st->fetch();
  if (!$e) out(['ok' => false, 'error' => 'Không còn nhân viên này.'], 404);
  if ((int)$e['id'] === (int)$u['id']) out(['ok' => false, 'error' => 'Không tự xoá tài khoản của chính mình được.'], 400);
  if (in_array($e['role'], ['owner', 'manager'], true) && $u['role'] !== 'owner')
    out(['ok' => false, 'error' => 'Chỉ chủ mới xoá được tài khoản chủ / quản lý.'], 403);
  if ($e['role'] === 'owner') {
    $st = db()->prepare("SELECT COUNT(*) FROM employees WHERE role = 'owner' AND active = 1 AND deleted = 0 AND id <> ?");
    $st->execute([$id]);
    if ((int)$st->fetchColumn() === 0) out(['ok' => false, 'error' => 'Đây là chủ duy nhất — không xoá được.'], 400);
  }

  /* Có dữ liệu ở bảng nào thì không xoá hẳn. */
  $coDuLieu = false;
  foreach (['attendance', 'assignments', 'payroll_items', 'payroll_published', 'memberships', 'sales', 'expenses',
            'stock_moves', 'shift_closes', 'shift_checks', 'debt_payments', 'void_requests'] as $b) {
    $st = db()->prepare("SELECT 1 FROM $b WHERE employee_id = ? LIMIT 1");
    $st->execute([$id]);
    if ($st->fetchColumn()) { $coDuLieu = true; break; }
  }
  $xoaHan = false;
  if (!$coDuLieu) {
    $pdo = db();
    $pdo->beginTransaction();
    try {
      $pdo->prepare('DELETE FROM attendance_edits WHERE requested_by = ?')->execute([$id]);
      $pdo->prepare('UPDATE attendance_edits SET decided_by = NULL WHERE decided_by = ?')->execute([$id]);
      $pdo->prepare('UPDATE audit_log SET employee_id = NULL WHERE employee_id = ?')->execute([$id]);
      $pdo->prepare('DELETE FROM employees WHERE id = ?')->execute([$id]);
      $pdo->commit();
      $xoaHan = true;
    } catch (PDOException $ex) {       /* còn chỗ nào trỏ tới — ẩn thay vì xoá */
      $pdo->rollBack();
    }
  }
  if (!$xoaHan) {
    db()->prepare('UPDATE employees SET deleted = 1, active = 0, phone = NULL WHERE id = ?')->execute([$id]);
    db()->prepare('DELETE FROM sessions WHERE employee_id = ?')->execute([$id]);
    shBoLichTuongLai($id);
  }
  shAudit((int)$u['id'], 'employee_del', "#$id {$e['name']}" . ($xoaHan ? '' : ' (ẩn, còn lịch sử)'));
  /* Giờ công chưa trả của tháng này — báo ngay lúc xoá để khỏi quên. */
  $gio = $xoaHan ? 0 : array_sum(shGioTheoBoPhan($id, date('Y-m'))) / 3600;
  out(['ok' => true, 'hard' => $xoaHan, 'hours' => round($gio, 2)]);
}

/* ===== sao lưu (chỉ CHỦ — trong đó có mọi thứ, kể cả số điện thoại khách) ===== */

case 'backup_list': {
  $u = shRequireUser();
  if ($u['role'] !== 'owner') out(['ok' => false, 'error' => 'Chỉ chủ quán xem được sao lưu.'], 403);
  global $DB_FILE;
  out(['ok' => true, 'rows' => shDsSaoLuu(), 'last' => shSetting('backup_last', ''),
       'error' => shSetting('backup_error', ''), 'db_size' => (int)@filesize($DB_FILE),
       'cron' => (int)shSetting('cron_last_run', '0')]);
}

case 'backup_now': {
  $u = shRequireUser();
  if ($u['role'] !== 'owner') out(['ok' => false, 'error' => 'Chỉ chủ quán làm được.'], 403);
  try { $ten = shSaoLuu(true); }
  catch (Throwable $e) { out(['ok' => false, 'error' => 'Sao lưu không được: ' . $e->getMessage()], 500); }
  if ($ten === null) out(['ok' => false, 'error' => 'Đang có một bản sao lưu chạy — đợi một lát rồi xem lại.'], 409);
  shAudit((int)$u['id'], 'backup_now', $ten);
  out(['ok' => true, 'name' => $ten, 'rows' => shDsSaoLuu()]);
}

/* Tải một bản về máy. Trả thẳng file (không phải JSON). */
case 'backup_get': {
  $u = shRequireUser();
  if ($u['role'] !== 'owner') out(['ok' => false, 'error' => 'Chỉ chủ quán tải được.'], 403);
  $ten = (string)inp('name', '');
  $f = shThuMucSaoLuu() . '/' . $ten;
  if (!preg_match('/^shifthub-\d{4}-\d{2}-\d{2}(-\d{4})?\.sqlite\.gz$/', $ten) || !is_file($f))
    out(['ok' => false, 'error' => 'Không thấy bản sao lưu này.'], 404);
  shAudit((int)$u['id'], 'backup_get', $ten);
  @set_time_limit(600);
  while (ob_get_level()) ob_end_clean();
  header('Content-Type: application/gzip');
  header('Content-Length: ' . filesize($f));
  header('Content-Disposition: attachment; filename="' . $ten . '"');
  header('Cache-Control: no-store');
  readfile($f);
  exit;
}

/* Hội viên, quầy bán, chốt ca — để riêng một file cho file này khỏi phình
   thêm. Lệnh nào gym.php cũng không nhận thì chính nó báo "không hợp lệ". */
default:
  require __DIR__ . '/gym.php';
}

/* ---------------- phụ trợ dùng chung ---------------- */

/* Người này lúc này có được phép chấm công không?

   Quán chọn một trong ba lối, đổi trong Cài đặt:
     'gps'  — chỉ cần đứng trong bán kính quán. Không cần ai trực màn hình.
     'code' — chỉ cần mã 6 số ngoài quầy. Không cần bật định vị.
     'both' — cả hai, chặt nhất.

   Trả về [cửa sổ mã (null nếu không dùng mã), lat, lng, khoảng cách, có xa không].
   Không đạt điều kiện thì dừng ngay tại đây, hàm gọi không phải kiểm lại. */
function shGuardPunch($employeeId) {
  $mode = shSetting('punch_mode', 'gps');

  /* Chế độ thử quy trình (chủ bật, tự tắt sau 2 tiếng): chấm công không
     cần mã, không cần đứng ở quán — để chủ ngồi nhà giả lập cả vòng ca. */
  if ((int)shSetting('gym_test_until', '0') > time()) {
    list($lat, $lng, $dist) = shReadPosition();
    return array(null, $lat, $lng, $dist, false);
  }

  $w = null;
  if ($mode === 'code' || $mode === 'both') {
    $w = shVerifyCode((string)inp('code', ''));
    if ($w === null)
      out(['ok' => false, 'error' => 'Mã không đúng hoặc đã hết hạn. Nhìn lại màn hình ở quầy.'], 400);
    if (shCodeUsed((int)$employeeId, $w))
      out(['ok' => false, 'error' => 'Mã này bạn vừa dùng rồi. Đợi mã mới hiện lên.'], 400);
  }

  list($lat, $lng, $dist, $far) = shReadPosition();

  if ($mode === 'gps' || $mode === 'both') {
    /* Không có toạ độ thì phải chặn. Nếu cho qua, ai muốn chấm ở nhà chỉ
       việc tắt định vị — thành ra cái khoá tự mở bằng cách gõ cửa. */
    if ($lat === null)
      out(['ok' => false, 'need' => 'gps',
           'error' => 'Chưa lấy được vị trí của bạn. Bật Định vị cho trình duyệt rồi thử lại — '
                    . 'nếu vẫn không được thì nhắn quản lý chấm giúp.'], 400);

    if ($dist === null)
      out(['ok' => false, 'error' => 'Quản lý chưa đặt vị trí quán. Nhắn quản lý vào Cài đặt đặt giúp.'], 503);

    if ($far) {
      $r = (int)shSetting('shop_radius_m', '100');
      out(['ok' => false, 'dist' => $dist,
           'error' => 'Bạn đang cách quán ' . shDoiKhoangCach($dist)
                    . '. Phải đứng trong khoảng ' . $r . 'm quanh quán mới chấm công được.'], 403);
    }
  }

  return array($w, $lat, $lng, $dist, $far);
}

/* 90 → "90m", 1240 → "1,2km". Người Việt đọc số thập phân bằng dấu phẩy. */
function shDoiKhoangCach($m) {
  if ($m < 1000) return $m . 'm';
  return str_replace('.', ',', (string)round($m / 1000, 1)) . 'km';
}

/* Đọc toạ độ nhân viên gửi lên và so với quán. Trả về [lat, lng, mét, xa?].

   Toạ độ có thể giả được bằng app fake GPS, nên ở đây KHÔNG chặn — chỉ
   ghi lại và gắn cờ. Chặn bằng GPS sẽ làm khổ người có máy bắt sóng kém
   trong khi vẫn không cản được người cố tình. Việc phải có mặt ở quán do
   mã 6 số ngoài quầy lo. */
function shReadPosition(): array {
  $lat = inp('lat'); $lng = inp('lng');
  if ($lat === null || $lng === null) return [null, null, null, false];

  $lat = (float)$lat; $lng = (float)$lng;
  $sLat = shSetting('shop_lat'); $sLng = shSetting('shop_lng');
  if ($sLat === null || $sLng === null) return [$lat, $lng, null, false];

  $dist   = shDistance($lat, $lng, (float)$sLat, (float)$sLng);
  $radius = (int)(shSetting('shop_radius_m', '100'));
  return [$lat, $lng, $dist, $dist > $radius];
}

/* Lưu ảnh selfie. Chỉ nhận data URL ảnh JPEG/PNG mà app đã nén sẵn.
   Ảnh nằm trong data/photos/ — thư mục đó đã có .htaccess chặn tải trực
   tiếp, muốn xem phải qua app. */
function shSavePhoto(string $dataUrl, int $employeeId, string $kind): ?string {
  global $DB_FILE;
  if ($dataUrl === '') return null;
  if (!preg_match('#^data:image/(jpeg|jpg|png);base64,#', $dataUrl, $m)) return null;
  /* Chặn trước khi giải mã: chuỗi base64 dài gấp rưỡi ảnh gốc, cắt ở đây
     thì không phải cấp phát bộ nhớ cho ảnh 50MB ai đó gửi lên nghịch. */
  if (strlen($dataUrl) > 3 * 1024 * 1024) return null;

  $bin = base64_decode(substr($dataUrl, strlen($m[0])), true);
  if ($bin === false || strlen($bin) > 2 * 1024 * 1024) return null;

  $dir = dirname($DB_FILE) . '/photos';
  if (!is_dir($dir)) @mkdir($dir, 0700, true);
  if (!is_file($dir . '/.htaccess'))
    @file_put_contents($dir . '/.htaccess', "Require all denied\nOrder allow,deny\nDeny from all\n");

  $ext  = $m[1] === 'png' ? 'png' : 'jpg';
  $name = date('Ymd-His') . "-e{$employeeId}-{$kind}-" . bin2hex(random_bytes(4)) . ".$ext";
  return @file_put_contents("$dir/$name", $bin) !== false ? $name : null;
}

/* Bảng lương một người một tháng (xem giải thích ở payroll_get). Tách ra
   hàm để màn của chủ và màn "Lương của tôi" của nhân viên dùng chung một
   cách tính — hai nơi tính hai kiểu là sớm muộn lệch nhau. */
function shBangLuong(int $eid, string $month, $bpMuon = null): array {

  $st = db()->prepare('SELECT id, name, rate, seniority, training, start_date, train_end, level_hold FROM employees WHERE id = ?');
  $st->execute([$eid]);
  $emp = $st->fetch();
  if (!$emp) out(['ok' => false, 'error' => 'Không có nhân viên này.'], 404);
  /* Nhân viên theo hợp đồng mới (có ngày chính thức, hoặc đang đào tạo):
     thâm niên + chuyên cần tự tính. Người cũ chưa khai gì: như trước. */
  $hdMoi = $emp['start_date'] !== '' || (int)$emp['training'];

  /* Giờ công tháng đó, tách theo bộ phận. Cộng bằng giây rồi mới đổi ra
     giờ, cùng cách với bảng công, để hai nơi không lệch nhau vài phút.

     Giữ nguyên số lẻ để nhân ra tiền; chỉ làm tròn lúc đưa lên màn hình.
     Làm tròn trước khi nhân thì bảng lương lệch bảng công vài trăm đồng,
     và không ai biết bên nào mới đúng. */
  /* Giờ đào tạo (trước ngày chính thức) không tính thù lao — HĐ Điều 3. */
  $secsBp = shGioTheoBoPhan($eid, $month, shTraTuNgay($emp));
  $gioDu  = array_sum($secsBp) / 3600;
  $gio    = round($gioDu, 2);

  /* Người làm MỘT bên mà có ca chưa ghi bộ phận (thêm tay, dữ liệu cũ) thì
     ca đó đương nhiên là của bên ấy. Để riêng thì dòng "Lương cứng · Gym"
     không tính tới nó: làm mà không được trả, cũng không ai được báo. */
  $motBen = shBpDuyNhat($eid);
  if ($motBen > 0 && ($secsBp[0] ?? 0) > 0) {
    $st = db()->prepare("SELECT 1 FROM payroll_items WHERE employee_id = ? AND month = ? AND source = 'hours' AND department_id = -1");
    $st->execute([$eid, $month]);
    if (!$st->fetchColumn()) {
      $secsBp[$motBen] = ($secsBp[$motBen] ?? 0) + $secsBp[0];
      unset($secsBp[0]);
    }
  }

  $tenBp = [];
  foreach (db()->query('SELECT id, name FROM departments ORDER BY sort, name')->fetchAll() as $d)
    $tenBp[(int)$d['id']] = $d['name'];

  /* Số giờ cho một dòng lương, theo mã bộ phận của dòng đó:

       0  = TỔNG giờ cả tháng, không thuộc bên nào — đúng như mọi bảng lương
            cũ vẫn tính, nên bảng cũ mở ra không đổi số.
      -1  = phần giờ của những ca CHƯA GHI bộ phận.
      >0  = giờ của đúng bên đó.

     Phải tách 0 với -1: trong bảng chấm công, ca không ghi bộ phận nằm ở
     khoá 0. Nếu để chung một mã thì dòng "chưa ghi bộ phận" hoá ra tính
     trên tổng, cộng chồng lên các dòng theo bên và trả dư gấp đôi. */
  $gioCua = function ($bp) use ($secsBp, $gioDu) {
    $bp = (int)$bp;
    if ($bp === 0)  return $gioDu;
    if ($bp === -1) return (isset($secsBp[0]) ? $secsBp[0] : 0) / 3600;
    return (isset($secsBp[$bp]) ? $secsBp[$bp] : 0) / 3600;
  };

  /* Một dòng lưu trong bảng → một hoặc vài dòng hiện ra. Dòng thâm niên
     tháng có mốc lên Level bị tách đôi: giờ trước mốc tính mức cũ, giờ từ
     mốc tính mức mới — đúng tới từng ngày, khỏi cãi nhau tháng đó tính
     Level nào. */
  $bac = shBacLuong(); $dk = shDieuKienCC(); $cong = null;
  $cuoiThang = date('Y-m-t', strtotime($month . '-01'));
  $phan = function (array $r) use ($gioCua, &$cong, $bac, $dk, $emp, $month, $cuoiThang) {
    $src = $r['source'];
    $mot = function ($label, $q, $rate, $ghi = '') {
      return ['label' => $label, 'qty' => $q, 'rate' => $rate, 'amount' => round($q * $rate, 1), 'auto' => $ghi];
    };
    if ($src === 'tn' || $src === 'cc') {
      if ((int)$emp['training']) return [$mot($r['label'], 0, 0, 'Đang đào tạo — chưa tính')];
      if ($emp['start_date'] === '') return [$mot($r['label'], 0, 0, 'Chưa khai ngày bắt đầu chính thức (màn Nhân viên)')];
      if ($emp['start_date'] > $cuoiThang) return [$mot($r['label'], 0, 0, 'Chính thức từ ' . date('d/m/Y', strtotime($emp['start_date'])))];
      if ($cong === null) $cong = shCongXet($emp, $month);
    }
    if ($src === 'tn') {
      $ra = [];
      $lvs = array_keys($cong['gio_lv']);
      foreach ($cong['gio_lv'] as $lv => $gio) {
        $muc = isset($bac[$lv]) ? $bac[$lv]['tn'] : 0;
        $ghi = count($lvs) > 1 ? ($lv === max($lvs) ? 'lên Level ' . $lv . ' trong tháng' : 'giờ trước mốc lên Level') : '';
        $ra[] = $mot($r['label'] . ' · Level ' . $lv, $gio, $muc, $ghi);
      }
      if (!$ra) {
        $lv = max(0, shLevelNgay($emp, $cuoiThang));
        $ra[] = $mot($r['label'] . ' · Level ' . $lv, 0, isset($bac[$lv]) ? $bac[$lv]['tn'] : 0);
      }
      return $ra;
    }
    if ($src === 'cc') {
      $lv   = max(0, shLevelNgay($emp, $cuoiThang));
      $muc  = isset($bac[$lv]) ? $bac[$lv]['cc'] : 0;
      $tre  = $cong['tre'];
      $treQua = array_filter($tre, function ($t) use ($dk) { return $t['phut'] > $dk['phut']; });
      $loi = [];
      if ($cong['buoi'] < $dk['buoi']) $loi[] = 'thiếu ' . ($dk['buoi'] - $cong['buoi']) . ' buổi';
      if ($cong['vang']) $loi[] = 'vắng ' . count($cong['vang']) . ' ca đã xếp (' . implode(', ', array_map(function ($v) {
          return date('d/m', strtotime($v['date'])) . ' ' . mb_strtolower($v['ca']); }, array_slice($cong['vang'], 0, 3))) . ')';
      if (count($tre) > $dk['tre']) $loi[] = 'trễ ' . count($tre) . ' lần (tối đa ' . $dk['tre'] . ')';
      if ($treQua) $loi[] = 'có ' . count($treQua) . ' lần trễ quá ' . $dk['phut'] . ' phút';
      $tuDong = !$loi;
      $che = (float)$r['qty'];                 // -1 tự động, 1 đạt, 0 không đạt (quản lý chọn)
      $dat = $che < 0 ? $tuDong : $che > 0;
      $ghi = $cong['buoi'] . '/' . $dk['buoi'] . ' buổi'
           . ($tre ? ' · trễ ' . count($tre) . ' lần (' . implode(', ', array_map(function ($t) {
               return date('d/m', strtotime($t['date'])) . ' ' . $t['phut'] . 'p'; }, array_slice($tre, 0, 5))) . (count($tre) > 5 ? '…' : '') . ')'
                   : ' · không trễ')
           . ($loi ? ' — ' . implode('; ', $loi) : ' — đạt')
           . ($che >= 0 ? ' · quản lý chọn: ' . ($che > 0 ? 'ĐẠT' : 'KHÔNG ĐẠT') : '');
      $d = $mot($r['label'] . ' · Level ' . $lv, $dat ? 1 : 0, $muc, $ghi);
      $d['cc'] = $che < 0 ? 'auto' : ($che > 0 ? 'yes' : 'no');
      $d['cc_auto'] = $tuDong;
      return [$d];
    }
    /* Việc ngoài luồng: mỗi sản phẩm + mốc một dòng = tổng giờ công những
       ngày đạt mốc đó × mức k/giờ đã ghi. */
    if ($src === 'nl') {
      $ds = shNgoaiLuongThang((int)$emp['id'], $month);
      if (!$ds) return [$mot($r['label'], 0, 0, 'Chưa ghi ngày nào (Thêm → Việc ngoài luồng)')];
      $nhom = [];
      foreach ($ds as $j) $nhom[$j['product'] . '|' . $j['tier_n'] . '|' . $j['rate']][] = $j;
      $ra = [];
      foreach ($nhom as $g) {
        $f = $g[0];
        $ghi = count($g) . ' ngày: ' . implode(', ', array_map(function ($j) {
                 return date('d/m', strtotime($j['date'])) . ' ' . str_replace('.', ',', (string)round(round($j['hours'], 2), 1)) . 'g'; }, array_slice($g, 0, 8)))
             . (count($g) > 8 ? '…' : '');
        $ra[] = $mot($r['label'] . ' · ' . $f['product'] . ' · mốc ' . $f['tier_n'] . ' ' . $f['unit'],
                     array_sum(array_column($g, 'hours')), $f['rate'], $ghi);
      }
      return $ra;
    }
    $q = $src === 'hours' ? $gioCua($r['department_id']) : (float)$r['qty'];
    return [$mot($r['label'], $q, (float)$r['rate'])];
  };

  $st = db()->prepare('SELECT * FROM payroll_items
                        WHERE employee_id = ? AND month = ?
                        ORDER BY sort, id');
  $doc = function () use ($st, $eid, $month, $hdMoi) {
    $st->execute([$eid, $month]);
    return shBoDongTrung($st->fetchAll(), $hdMoi);
  };
  $tatCa = $doc();

  /* ---- tách bảng lương theo bộ phận ----

     Người làm hai bên thì mỗi bên là một BẢNG LƯƠNG RIÊNG: giờ riêng, hệ số
     riêng, thưởng riêng, tổng riêng, và gửi cho nhân viên cũng là hai tấm
     ảnh riêng. Gộp vào một bảng thì cái tổng ở dưới cùng không trả lời được
     câu hỏi "bên gym tháng này trả bao nhiêu".

     Người chỉ làm một bên thì không tách gì cả — vẫn một bảng như cũ. */
  $stBp = db()->prepare('SELECT COUNT(*) FROM employee_departments WHERE employee_id = ?');
  $stBp->execute([$eid]);
  $tach = ((int)$stBp->fetchColumn()) >= 2;

  /* Tháng có ghi việc ngoài luồng → bảo đảm có dòng 'nl' (ở Khoản chung). */
  $stNl = db()->prepare('SELECT 1 FROM side_jobs WHERE employee_id = ? AND work_date LIKE ? LIMIT 1');
  $stNl->execute([$eid, $month . '-%']);
  $coNl = (bool)$stNl->fetchColumn();
  $themNl = function () use (&$tatCa, $doc, $eid, $month) {
    foreach ($tatCa as $r) if ($r['source'] === 'nl') return;
    shThemDongLuong($eid, $month, 'Việc ngoài luồng', 'nl', 0, 0, 0, 97);
    $tatCa = $doc();
  };

  $tenTab = function ($id) use ($tenBp) {
    if ($id === 0)  return 'Khoản chung';
    if ($id === -1) return 'Chưa ghi bộ phận';
    return isset($tenBp[$id]) ? $tenBp[$id] : 'Bộ phận đã xoá';
  };

  /* Người làm hai bên: tháng mới mở lần đầu mà có thâm niên thì dựng sẵn
     dòng thâm niên ở "Khoản chung" (tính trên tổng giờ cả tháng). */
  if ($tach && !$tatCa && $hdMoi) {
    shThemDongLuong($eid, $month, 'Thâm niên', 'tn', 0, 0, 0, 98);
    shThemDongLuong($eid, $month, 'Chuyên cần', 'cc', 0, -1, 0, 99);
    $tatCa = $doc();
  } elseif ($tach && !$tatCa && (float)$emp['seniority'] > 0) {
    shThemDongLuong($eid, $month, 'Thâm niên', 'hours', 0, 0, (float)$emp['seniority'], 99);
    $tatCa = $doc();
  }

  /* Bảng còn trắng của người làm MỘT bên thì để phần dựng sẵn ở dưới chạy
     trước (nó chỉ chạy khi bảng trống), rồi mới thêm dòng ngoài luồng. */
  if ($coNl && ($tatCa || $tach)) $themNl();

  $tabs = [];
  $bpXem = null;
  if ($tach) {
    /* Thứ tự: các bên người này làm → giờ chưa ghi bộ phận → khoản chung.
       Hai mục sau chỉ hiện khi thật sự có gì trong đó, không thì mỗi người
       lúc nào cũng thừa hai tab trống. */
    $ma = [];
    foreach (shDeptsOf($eid) as $d) $ma[] = (int)$d['id'];
    foreach (array_keys($secsBp) as $id)                    // bên đã đổi giữa tháng
      if ($id > 0 && !in_array($id, $ma, true)) $ma[] = $id;
    foreach ($tatCa as $r)                                   // bên chỉ còn trong bảng lương
      if ((int)$r['department_id'] > 0 && !in_array((int)$r['department_id'], $ma, true))
        $ma[] = (int)$r['department_id'];

    $coDong = function ($id) use ($tatCa) {
      foreach ($tatCa as $r) if ((int)$r['department_id'] === $id) return true;
      return false;
    };
    if ((isset($secsBp[0]) && $secsBp[0] > 0) || $coDong(-1)) $ma[] = -1;
    if ($coDong(0)) $ma[] = 0;

    /* Tổng của từng bảng, hiện luôn trên nút chuyển — nhìn phát thấy cả hai
       bên trả bao nhiêu mà không phải bấm qua bấm lại. */
    foreach ($ma as $id) {
      $t = 0.0;
      foreach ($tatCa as $r) {
        if ((int)$r['department_id'] !== $id) continue;
        foreach ($phan($r) as $pp) $t += $pp['amount'];
      }
      $tabs[] = ['id' => $id, 'name' => $tenTab($id),
                 /* Tab "Khoản chung" không gắn với giờ của bên nào — hiện
                    tổng giờ ở đó chỉ mời người ta nhân nhầm lần nữa. */
                 'hours' => $id === 0 ? null : round($gioCua($id), 2),
                 'total' => round($t, 1),
                 'empty' => !$coDong($id)];
    }

    $muon = $bpMuon;
    foreach ($tabs as $t) if ($muon !== null && $t['id'] === $muon) $bpXem = $muon;
    if ($bpXem === null) $bpXem = $tabs ? $tabs[0]['id'] : 0;

    $items = [];
    foreach ($tatCa as $r) if ((int)$r['department_id'] === $bpXem) $items[] = $r;
  } else {
    /* Bảng đã tách theo bên mà có giờ của một bên chưa dòng nào tính (đổi bộ
       phận giữa tháng, sau khi bảng đã dựng) → thêm dòng cho bên đó. Có dòng
       tính trên tổng giờ rồi thì thôi. */
    $coBen = [];
    foreach ($tatCa as $r) if ($r['source'] === 'hours' && !shLaThamNienTay($r)) $coBen[(int)$r['department_id']] = true;
    if ($coBen && !isset($coBen[0])) {
      $them = false;
      foreach ($secsBp as $bp => $v) {
        $ma = (int)$bp === 0 ? -1 : (int)$bp;
        if ($v <= 0 || isset($coBen[$ma])) continue;
        shThemDongLuong($eid, $month, 'Lương cứng · ' . ($ma === -1 ? 'chưa ghi bộ phận' : ($tenBp[$ma] ?? 'bộ phận đã xoá')),
                        'hours', $ma, 0, shRate($eid, max(0, $ma)), 2);
        $them = true;
      }
      if ($them) $tatCa = $doc();
    }
    $items = $tatCa;
  }

  /* Bảng đang mở còn trắng thì dựng sẵn dòng lương cứng của bên đó, để khỏi
     nhìn bảng trống rồi tự đoán phải gõ gì. */
  if ($tach && !$items && $bpXem !== 0) {
    shThemDongLuong($eid, $month, 'Lương cứng · ' . mb_strtolower($tenTab($bpXem)), 'hours',
                    $bpXem, 0, shRate($eid, max(0, $bpXem)), 1);
    $tatCa = $doc();
    $items = [];
    foreach ($tatCa as $r) if ((int)$r['department_id'] === $bpXem) $items[] = $r;
    foreach ($tabs as &$tb) if ($tb['id'] === $bpXem) $tb['empty'] = false;
    unset($tb);
  }

  /* Lần đầu mở tháng của người này thì dựng sẵn hai dòng quen thuộc, để
     không phải nhìn một bảng trắng rồi tự đoán phải gõ gì. */
  if (!$tach && !$items) {
    $t   = 1;

    /* Mỗi bên có giờ là một dòng lương cứng riêng, với hệ số riêng của bên
       đó. Gộp làm một dòng thì phải nhân tất cả bằng một hệ số, mà người
       làm hai bên hai giá thì con số nào cũng sai.

       Nhưng chỉ tách khi thật sự có giờ của từng bên. Cả tháng không ca nào
       ghi bộ phận — quán chỉ một bên, hoặc dữ liệu từ trước — thì vẫn một
       dòng "Lương cứng" trên tổng giờ, y như cũ. */
    $coGio  = array_filter($secsBp, function ($v) { return $v > 0; });
    $coTheoBen = false;
    foreach ($coGio as $bp => $v) if ((int)$bp > 0) $coTheoBen = true;

    if ($coTheoBen) {
      foreach (array_keys($coGio) as $bp) {
        $bp  = (int)$bp;
        $ma  = $bp === 0 ? -1 : $bp;      // 0 trong bảng công = chưa ghi bộ phận
        $ten = $bp === 0 ? 'Lương cứng · chưa ghi bộ phận'
             : 'Lương cứng · ' . (isset($tenBp[$bp]) ? $tenBp[$bp] : 'bộ phận đã xoá');
        shThemDongLuong($eid, $month, $ten, 'hours', $ma, 0, shRate($eid, $bp), $t++);
      }
    } else {
      shThemDongLuong($eid, $month, 'Lương cứng', 'hours', 0, 0, (float)$emp['rate'], $t++);
    }
    /* Thâm niên tính trên tổng giờ, không thuộc bên nào — hệ số lấy mức thâm
       niên đặt ở màn Nhân viên. */
    if ($hdMoi) {
      shThemDongLuong($eid, $month, 'Thâm niên', 'tn', 0, 0, 0, $t++);
      shThemDongLuong($eid, $month, 'Chuyên cần', 'cc', 0, -1, 0, $t++);
    } else {
      shThemDongLuong($eid, $month, 'Thâm niên', 'hours', 0, 0, (float)$emp['seniority'], $t++);
    }
    if ($coNl) shThemDongLuong($eid, $month, 'Việc ngoài luồng', 'nl', 0, 0, 0, $t++);

    $items = $doc();
  }

  $rows = []; $tong = 0.0;
  foreach ($items as $r) foreach ($phan($r) as $iPhan => $pp) {
    $tuGio = in_array($r['source'], ['hours', 'tn', 'nl'], true);
    $bp    = (int)$r['department_id'];
    $qtyDu = $pp['qty'];
    $tien  = $pp['amount'];
    $tong += $tien;
    $rows[] = [
      'id'     => (int)$r['id'],
      'part'   => $iPhan,
      'label'  => in_array($r['source'], ['tn', 'cc', 'nl'], true) ? $pp['label'] : $r['label'],
      'auto_note' => $pp['auto'],
      'cc'     => $pp['cc'] ?? null,
      'cc_auto'=> $pp['cc_auto'] ?? null,
      'source' => $r['source'],
      'department_id' => $bp,
      'department'    => $bp === -1 ? 'chưa ghi bộ phận'
                       : ($bp > 0 ? (isset($tenBp[$bp]) ? $tenBp[$bp] : 'bộ phận đã xoá') : null),
      'qty'    => $tuGio ? round($qtyDu, 2) : (float)$qtyDu,      // số hiển thị
      /* Số giờ chưa làm tròn của ĐÚNG dòng này, để giao diện nhân ra tiền
         giống hệt máy chủ trong lúc người dùng đang gõ hệ số. */
      'qty_exact' => $qtyDu,
      'rate'   => (float)$pp['rate'],
      'note'   => (string)$r['note'],
      'amount' => $tien,
      /* Bảng đã tách theo bên mà còn một dòng tính trên TỔNG giờ thì số giờ
         đó đã được trả ở các bảng bên rồi — để yên là trả trùng. Đánh dấu
         để giao diện nói ra, chứ đừng tự xoá hộ. */
      'warn_total' => $tach && $r['source'] === 'hours' && $bp === 0,
    ];
  }

  /* Danh sách bên để chọn khi thêm dòng theo giờ công: bên người này làm
     được, cộng thêm bên đã có giờ trong tháng (kể cả 0 = chưa ghi bộ phận,
     để giờ cũ không bị bỏ quên ngoài bảng lương). */
  $chonBp = [['id' => 0, 'name' => 'Tất cả bộ phận', 'hours' => round($gioDu, 2)]];
  $daCo   = [0 => true];
  foreach (shDeptsOf($eid) as $d) {
    $daCo[(int)$d['id']] = true;
    $chonBp[] = ['id' => (int)$d['id'], 'name' => $d['name'],
                 'hours' => round($gioCua((int)$d['id']), 2)];
  }
  /* Bên có giờ mà người này không còn thuộc nữa (đổi bộ phận giữa tháng)
     vẫn phải chọn được, không thì số giờ đó không có dòng nào để tính. */
  foreach (array_keys($secsBp) as $id) {
    if ($id === 0 || isset($daCo[$id])) continue;
    $chonBp[] = ['id' => $id,
                 'name' => isset($tenBp[$id]) ? $tenBp[$id] : 'bộ phận đã xoá',
                 'hours' => round($gioCua($id), 2)];
  }
  if (isset($secsBp[0]) && $secsBp[0] > 0)
    $chonBp[] = ['id' => -1, 'name' => 'Chưa ghi bộ phận',
                 'hours' => round($secsBp[0] / 3600, 2)];


  /* Tháng trước có bảng lương thì mới mời chép — nút hiện ra rồi bấm vào
     báo "không có gì để chép" là làm phiền người ta. */
  $truoc = date('Y-m', strtotime($month . '-01 -1 month'));
  if ($tach) {
    $st = db()->prepare('SELECT COUNT(*) FROM payroll_items
                          WHERE employee_id = ? AND month = ? AND department_id = ?');
    $st->execute([$eid, $truoc, $bpXem]);
  } else {
    $st = db()->prepare('SELECT COUNT(*) FROM payroll_items WHERE employee_id = ? AND month = ?');
    $st->execute([$eid, $truoc]);
  }

  return [
    'ok'       => true,
    'employee' => ['id' => (int)$emp['id'], 'name' => $emp['name']],
    'month'    => $month,
    'hours'    => $gio,
    /* Giờ chưa làm tròn, để giao diện nhân ra tiền giống hệt máy chủ lúc
       người dùng đang gõ. */
    'hours_exact' => $gioDu,
    'rows'     => $rows,
    'departments' => $chonBp,
    /* Có tách bảng theo bộ phận hay không, và đang mở bảng nào. Giao diện
       chỉ hiện dãy nút chuyển bảng khi thật sự có nhiều hơn một bảng. */
    'split'    => $tach,
    'tabs'     => $tabs,
    'department_id' => $bpXem,
    'department'    => $bpXem === null ? null : $tenTab($bpXem),
    /* Giờ công của riêng bảng đang mở — đây mới là con số nhân ra tiền ở
       bảng này, chứ không phải tổng giờ cả tháng. */
    'tab_hours' => $bpXem === null ? $gio
                 : ($bpXem === 0 ? null : round($gioCua($bpXem), 2)),
    /* Giờ của những ca chưa ghi bộ phận. Không giấu đi: nó vẫn nằm trong
       tổng, nên nếu chia lương theo từng bên thì phần này sẽ rơi ra ngoài
       và quản lý cần biết để vào sửa lại ca. */
    'unassigned_hours' => isset($secsBp[0]) ? round($secsBp[0] / 3600, 2) : 0,
    'total'    => round($tong, 1),
    'hd'       => shThongTinHd($emp, $month),
    'ca_loi'   => shCaCanXem($eid, $month),
    'dang_ca'  => shVaoCaLuc($eid, $month),
    'can_copy' => ((int)$st->fetchColumn()) > 0,
    'prev_month' => $truoc,
  ];
}

/* Sổ tay có gì mới cho người này: số điều mới / vừa sửa từ lần đọc trước, và
   số câu hỏi của họ vừa được trả lời. */
function shSoTayMoi(int $uid): array {
  $st = db()->prepare('SELECT COUNT(*) FROM handbook WHERE active = 1 AND updated_at > ?');
  $st->execute([(int)shSetting('sotay_seen_' . $uid, '0')]);
  $moi = (int)$st->fetchColumn();
  $st = db()->prepare("SELECT COUNT(*) FROM handbook_asks WHERE employee_id = ? AND status = 'answered' AND seen_at = 0");
  $st->execute([$uid]);
  return ['moi' => $moi, 'tra_loi' => (int)$st->fetchColumn()];
}

/* Một dòng sửa chữa gửi về app. */
function shBaoHanhDong(array $r): array {
  return ['id' => (int)$r['id'], 'device' => $r['device'], 'fix_date' => $r['fix_date'], 'vendor' => $r['vendor'], 'phone' => $r['phone'],
          'work' => $r['work'], 'cost' => (int)$r['cost'], 'months' => (int)$r['months'], 'until' => $r['until'], 'note' => $r['note'],
          'photos' => (int)$r['photos'], 'created_at' => (int)$r['created_at'], 'created_name' => $r['created_name'],
          'updated_at' => (int)$r['updated_at'], 'updated_name' => $r['updated_name']];
}

function shNgayHopLe(string $d): bool {
  if (!preg_match('/^(\d{4})-(\d{2})-(\d{2})$/', $d, $m)) return false;
  return checkdate((int)$m[2], (int)$m[3], (int)$m[1]);
}

/* Cộng tháng kiểu bảo hành: 11/12/2026 + 12 tháng = 11/12/2027. Ngày không
   có trong tháng đích (31/01 + 1 tháng) thì lấy ngày cuối tháng đó. */
/* Ảnh hoá đơn / phiếu bảo hành là bằng chứng: chủ xoá được mọi ảnh; quản
   lý chỉ xoá ảnh chính mình vừa thêm trong 24 giờ (chọn nhầm ảnh thì sửa). */
function shXoaAnhSuaDuoc(array $u, array $p): bool {
  if ($u['role'] === 'owner') return true;
  return (int)$p['employee_id'] === (int)$u['id'] && (int)$p['created_at'] > time() - 86400;
}

/* Bảo hành sắp hết trong 30 ngày tới — nhắc chủ kiểm máy trước khi hết. */
function shBaoHanhSapHet(): array {
  $st = db()->prepare("SELECT id, device, until, vendor FROM repairs WHERE until <> '' AND until >= ? AND until <= ? ORDER BY until LIMIT 5");
  $st->execute([date('Y-m-d'), date('Y-m-d', strtotime('+30 days'))]);
  return array_map(function ($r) { return ['id' => (int)$r['id'], 'device' => $r['device'], 'until' => $r['until'], 'vendor' => $r['vendor']]; }, $st->fetchAll());
}

/* ===== việc ngoài luồng: helpers ===== */

/* Danh mục sản phẩm. Lần đầu (chưa có gì) dựng sẵn "Vô lược nước hoa" theo
   bảng mốc chủ đang dùng: 30 bịch +4k, 60 +10k, 75 +14k, 100 +20k mỗi giờ. */
function shSpNgoai(): array {
  if (!(int)db()->query('SELECT COUNT(*) FROM side_products')->fetchColumn())
    db()->prepare("INSERT INTO side_products (name, unit, sub_unit, per, tiers, pos, created_at) VALUES (?,?,?,?,?,0,?)")
        ->execute(['Vô lược nước hoa', 'bịch', 'lược', 12, json_encode([['n' => 30, 'k' => 4], ['n' => 60, 'k' => 10], ['n' => 75, 'k' => 14], ['n' => 100, 'k' => 20]]), time()]);
  $ra = [];
  foreach (db()->query('SELECT * FROM side_products ORDER BY active DESC, pos, id')->fetchAll() as $p) {
    $t = json_decode($p['tiers'], true);
    $ra[] = ['id' => (int)$p['id'], 'name' => $p['name'], 'unit' => $p['unit'], 'sub_unit' => $p['sub_unit'], 'per' => (int)$p['per'],
             'tiers' => is_array($t) ? $t : [], 'active' => (int)$p['active']];
  }
  return $ra;
}

/* Giờ công đã chấm ra của một người trong một ngày (mọi ca, mọi bộ phận). */
function shGioNgay(int $eid, string $ngay): float {
  $st = db()->prepare('SELECT COALESCE(SUM(clock_out_at - clock_in_at), 0) FROM attendance
                        WHERE employee_id = ? AND work_date = ? AND clock_out_at IS NOT NULL');
  $st->execute([$eid, $ngay]);
  return (int)$st->fetchColumn() / 3600;
}

/* Các dòng việc ngoài luồng của một người trong tháng, kèm giờ công từng ngày. */
function shNgoaiLuongThang(int $eid, string $month): array {
  $st = db()->prepare('SELECT * FROM side_jobs WHERE employee_id = ? AND work_date LIKE ? ORDER BY work_date, id');
  $st->execute([$eid, $month . '-%']);
  $ra = [];
  foreach ($st->fetchAll() as $j) {
    $g = shGioNgay($eid, $j['work_date']);
    $ra[] = ['date' => $j['work_date'], 'product' => $j['product'], 'unit' => $j['unit'], 'tier_n' => (int)$j['tier_n'],
             'rate' => (float)$j['rate'], 'hours' => $g, 'amount' => round($g * (float)$j['rate'], 1)];
  }
  return $ra;
}

/* Chữ của mục thứ i: 0 → A … 25 → Z, 26 → AA… */
function shChuMuc(int $i): string {
  $s = '';
  for ($i++; $i > 0; $i = intdiv($i, 26)) { $i--; $s = chr(65 + $i % 26) . $s; }
  return $s;
}

/* Tìm mục theo tên (không phân biệt hoa thường), chưa có thì thêm vào cuối. */
function shSoTayMucTheoTen(string $ten): int {
  $st = db()->prepare('SELECT id FROM handbook_cats WHERE name = ? COLLATE NOCASE ORDER BY id LIMIT 1');
  $st->execute([$ten]);
  if ($id = (int)$st->fetchColumn()) return $id;
  $pos = (int)db()->query('SELECT COALESCE(MAX(pos), -1) + 1 FROM handbook_cats')->fetchColumn();
  db()->prepare('INSERT INTO handbook_cats (name, pos, created_at) VALUES (?,?,?)')->execute([$ten, $pos, time()]);
  return (int)db()->lastInsertId();
}

/* Sổ tay từ trước khi có mục cha: gom theo "nhóm" cũ thành mục (không nhóm
   → "Chung"), giữ đúng thứ tự số điều cũ. Chỉ chạy khi còn điều chưa có mục. */
function shSoTayChiaMuc(): void {
  $pdo = db();
  if (!$pdo->query('SELECT 1 FROM handbook WHERE cat_id = 0 LIMIT 1')->fetchColumn()) return;
  $pdo->beginTransaction();
  foreach ($pdo->query('SELECT grp, MIN(no) m FROM handbook WHERE cat_id = 0 GROUP BY grp ORDER BY m')->fetchAll() as $g) {
    $cid = shSoTayMucTheoTen(trim($g['grp']) !== '' ? trim($g['grp']) : 'Chung');
    $pdo->prepare('UPDATE handbook SET cat_id = ?, pos = no WHERE cat_id = 0 AND grp = ?')->execute([$cid, $g['grp']]);
  }
  $pdo->commit();
}

/* Cây sổ tay: các mục (chữ A, B… theo thứ tự) và các điều (mã A1, A2…).
   Chỉ điều ĐANG HIỆN mới chiếm số — nhân viên không bao giờ thấy số nhảy cóc
   vì một bản nháp; bản nháp có mã rỗng. Điều xếp theo mục rồi theo pos. */
function shSoTayCay(bool $ql): array {
  $cats = []; $thu = [];
  foreach (db()->query('SELECT * FROM handbook_cats ORDER BY pos, id')->fetchAll() as $i => $c) {
    $cats[(int)$c['id']] = ['id' => (int)$c['id'], 'name' => $c['name'], 'letter' => shChuMuc($i), 'n' => 0, 'nhap' => 0];
    $thu[(int)$c['id']] = $i;
  }
  $rows = [];
  foreach (db()->query('SELECT * FROM handbook ORDER BY pos, id')->fetchAll() as $r) {
    $cid = (int)$r['cat_id'];
    if (!isset($cats[$cid])) continue;
    $hien = (int)$r['active'];
    if (!$hien && !$ql) continue;
    $ma = '';
    if ($hien) { $cats[$cid]['n']++; $ma = $cats[$cid]['letter'] . $cats[$cid]['n']; }
    else $cats[$cid]['nhap']++;
    $rows[] = ['id' => (int)$r['id'], 'no' => (int)$r['no'], 'code' => $ma, 'cat_id' => $cid, 'title' => $r['title'], 'body' => $r['body'],
               'active' => $hien, 'updated_at' => (int)$r['updated_at'], '_k' => [$thu[$cid], (int)$r['pos'], (int)$r['id']]];
  }
  usort($rows, function ($a, $b) { return $a['_k'] <=> $b['_k']; });
  foreach ($rows as &$r) unset($r['_k']);
  unset($r);
  return [array_values($cats), $rows];
}

/* Mã hiện tại (A3) của một điều; '' nếu là nháp. */
function shSoTayMa(int $id): string {
  foreach (shSoTayCay(true)[1] as $r) if ($r['id'] === $id) return $r['code'];
  return '';
}

/* Dời một dòng lên / xuống một bậc trong danh sách $ids (đã xếp đúng thứ tự):
   đánh lại pos 0, 1, 2… cho liền rồi đổi chỗ với dòng bên cạnh. */
function shDoiThuTu(string $bang, array $ids, int $id, int $dir): void {
  $i = array_search($id, $ids, true);
  if ($i === false) out(['ok' => false, 'error' => 'Không thấy dòng này.'], 404);
  $j = $i + ($dir < 0 ? -1 : 1);
  if ($j < 0 || $j >= count($ids)) out(['ok' => true]);
  [$ids[$i], $ids[$j]] = [$ids[$j], $ids[$i]];
  $pdo = db();
  $pdo->beginTransaction();
  $st = $pdo->prepare("UPDATE $bang SET pos = ? WHERE id = ?");
  foreach ($ids as $k => $x) $st->execute([$k, $x]);
  $pdo->commit();
}

/* Ca (ngày, mã ca) đã bắt đầu chưa — xếp / xoá lịch chỉ đụng ca CHƯA tới. */
function shCaChuaToi(): callable {
  $gio = []; $now = time();
  foreach (db()->query('SELECT id, start_time FROM shifts')->fetchAll() as $c) $gio[(int)$c['id']] = $c['start_time'];
  return function (string $ngay, int $ca) use ($gio, $now) { return strtotime($ngay . ' ' . ($gio[$ca] ?? '00:00')) > $now; };
}
function shXoaCaChuaToi(string $tu, string $den): int {
  $moCa = shCaChuaToi(); $n = 0;
  $st = db()->prepare('SELECT id, work_date, shift_id FROM assignments WHERE work_date BETWEEN ? AND ?');
  $st->execute([max($tu, shToday()), $den]);
  $xoa = db()->prepare('DELETE FROM assignments WHERE id = ?');
  foreach ($st->fetchAll() as $r)
    if ($moCa($r['work_date'], (int)$r['shift_id'])) { $xoa->execute([(int)$r['id']]); $n++; }
  return $n;
}

/* Người nghỉ làm (xoá hoặc tắt): bỏ đăng ký rảnh từ hôm nay, bỏ ca đã xếp từ
   ngày mai. Ca đã qua giữ nguyên cho bảng công. */
function shBoLichTuongLai(int $eid): void {
  db()->prepare('DELETE FROM availability WHERE employee_id = ? AND work_date >= ?')->execute([$eid, shToday()]);
  db()->prepare('DELETE FROM assignments WHERE employee_id = ? AND work_date > ?')->execute([$eid, shToday()]);
}

/* Dòng lương cứng của tháng này (chưa gửi) còn tính theo hệ số KHÁC hệ số vừa
   đặt. Bảng lương giữ hệ số riêng từng tháng nên không tự đổi theo — chỉ báo
   để quản lý quyết, đổi hộ là đổi tiền của cả những ngày đã làm. */
function shDongGiaCu(int $eid): array {
  $st = db()->prepare("SELECT p.* FROM payroll_items p
                        WHERE p.employee_id = ? AND p.month = ? AND p.source = 'hours'
                          AND NOT EXISTS (SELECT 1 FROM payroll_published x WHERE x.employee_id = p.employee_id AND x.month = p.month)");
  $st->execute([$eid, date('Y-m')]);
  $ra = [];
  foreach ($st->fetchAll() as $r) {
    if (shLaThamNienTay($r) || mb_stripos($r['label'], 'lương cứng') !== 0) continue;
    $moi = shRate($eid, max(0, (int)$r['department_id']));
    if (abs($moi - (float)$r['rate']) > 0.0001) $ra[] = ['label' => $r['label'], 'rate' => (float)$r['rate'], 'moi' => $moi];
  }
  return $ra;
}

/* Ca của chính mình còn treo vì quên chấm ra (40 ngày gần đây) — để nhắc
   ngay trên màn chấm công và cho tự báo giờ về. */
function shCaQuenCuaToi(int $eid): array {
  $st = db()->prepare("SELECT id, work_date, clock_in_at, clock_out_at, flags, out_claim FROM attendance
                        WHERE employee_id = ? AND work_date >= ? AND clock_out_at IS NOT NULL
                          AND (flags LIKE '%TOO_LONG%' OR flags LIKE '%NO_CLOCK_OUT%')
                        ORDER BY clock_in_at DESC LIMIT 5");
  $st->execute([$eid, shAddDays(shToday(), -40)]);
  $ra = [];
  foreach ($st->fetchAll() as $a)
    $ra[] = ['id' => (int)$a['id'], 'date' => $a['work_date'], 'in' => date('H:i', (int)$a['clock_in_at']),
             'hours' => round(((int)$a['clock_out_at'] - (int)$a['clock_in_at']) / 3600, 1),
             'kind' => strpos((string)$a['flags'], 'TOO_LONG') !== false ? 'long' : 'auto',
             'claim' => $a['out_claim'] !== null ? date('H:i', (int)$a['out_claim']) : null];
  return $ra;
}

/* Dòng tóm tắt hợp đồng cho đầu bảng lương: Level, buổi đào tạo, nhắc
   thưởng hoàn thành đào tạo khi đủ 3 tháng chính thức. */
function shThongTinHd(array $emp, string $month): ?array {
  if ($emp['start_date'] === '' && !(int)$emp['training']) return null;
  $cuoi = date('Y-m-t', strtotime($month . '-01'));
  $kq = ['training' => (int)$emp['training'], 'start_date' => $emp['start_date'],
         'buoi_dao_tao' => shBuoiDaoTao($emp), 'level' => shLevelNgay($emp, $cuoi),
         'hold' => (int)$emp['level_hold'], 'next' => shNgayLenLevel($emp, $cuoi), 'thuong_dt' => ''];
  if ($emp['train_end'] !== '' && $emp['start_date'] !== '') {
    $du3 = shCongThang($emp['start_date'], 3);
    if (substr($du3, 0, 7) === $month) $kq['thuong_dt'] = $du3;
  }
  return $kq;
}

/* Mọi bảng lương của một người trong tháng — người làm hai bên có hai bảng.
   Chỉ giữ phần nhân viên cần xem. */
function shBangLuongDu(int $eid, string $month): array {
  $dau = shBangLuong($eid, $month, null);
  $ma  = $dau['split'] ? array_column($dau['tabs'], 'id') : [null];
  $bang = []; $tong = 0.0;
  foreach ($ma as $bp) {
    $d = ($bp === null || $bp === $dau['department_id']) ? $dau : shBangLuong($eid, $month, $bp);
    if ($d['split'] && !$d['rows']) continue;
    $bang[] = ['employee' => $d['employee'], 'month' => $month, 'hours' => $d['hours'], 'split' => $d['split'],
               'department' => $d['department'], 'tab_hours' => $d['tab_hours'], 'total' => $d['total'],
               'rows' => array_map(function ($r) {
                 return ['label' => $r['label'], 'source' => $r['source'], 'department' => $r['department'],
                         'qty' => $r['qty'], 'rate' => $r['rate'], 'amount' => $r['amount'],
                         'note' => trim($r['auto_note'] . ($r['auto_note'] !== '' && $r['note'] !== '' ? ' · ' : '') . $r['note'])];
               }, $d['rows'])];
    $tong += $d['total'];
  }
  return ['sheets' => $bang, 'total' => round($tong, 1)];
}

function shLuongDau(array $du): string { return md5(json_encode($du['sheets'], JSON_UNESCAPED_UNICODE)); }

/* Trạng thái gửi của một bảng, cho màn của chủ. */
function shLuongDaGui(int $eid, string $month): ?array {
  $st = db()->prepare('SELECT total, sig, published_at, seen_at FROM payroll_published WHERE employee_id = ? AND month = ?');
  $st->execute([$eid, $month]);
  $r = $st->fetch();
  if (!$r) return null;
  return ['at' => (int)$r['published_at'], 'seen_at' => (int)$r['seen_at'], 'total' => (float)$r['total'],
          'changed' => shLuongDau(shBangLuongDu($eid, $month)) !== $r['sig']];
}

/* Lưu phần hợp đồng của form Nhân viên: đang đào tạo / ngày chính thức /
   giữ Level. Ngày chính thức mới (hoặc đổi) → dựng dòng thâm niên + chuyên
   cần tự tính từ tháng này. */
function shLuuHopDong(int $id, int $nguoiSua): void {
  $st = db()->prepare('SELECT training, start_date, level_hold FROM employees WHERE id = ?');
  $st->execute([$id]);
  $cu = $st->fetch();
  if (!$cu) return;
  $dt  = inp('training')   !== null ? (int)(bool)inp('training') : (int)$cu['training'];
  $sd  = inp('start_date') !== null ? (string)inp('start_date') : (string)$cu['start_date'];
  if ($sd !== '' && !preg_match('/^\d{4}-\d{2}-\d{2}$/', $sd)) $sd = (string)$cu['start_date'];
  $giu = inp('level_hold') !== null ? max(-1, min(7, (int)inp('level_hold'))) : (int)$cu['level_hold'];
  /* Máy quầy không phải người làm ca; chủ / quản lý không qua đào tạo. */
  $st = db()->prepare('SELECT role, seniority FROM employees WHERE id = ?');
  $st->execute([$id]);
  $nv = $st->fetch();
  if ($nv && $nv['role'] !== 'staff') $dt = 0;
  if ($nv && $nv['role'] === 'counter') $sd = '';
  /* Đang đào tạo thì chưa có ngày chính thức — khai cả hai là tự mâu thuẫn. */
  if ($dt) $sd = '';
  db()->prepare('UPDATE employees SET training = ?, start_date = ?, level_hold = ? WHERE id = ?')
      ->execute([$dt, $sd, $giu, $id]);
  if ($sd !== '' && $sd !== (string)$cu['start_date']) {
    if ((int)$cu['training'])
      db()->prepare('UPDATE employees SET train_end = ? WHERE id = ?')->execute([$sd, $id]);
    shDungThuongTuDong($id);
  }
  /* Bỏ ngày chính thức (khai nhầm): bảng lương tháng này trở đi quay về
     dòng thâm niên gõ tay như trước, không để lại hai dòng tự tính bằng 0. */
  if ($sd === '' && !$dt && (string)$cu['start_date'] !== '') {
    $thang = date('Y-m');
    $st = db()->prepare('SELECT * FROM payroll_items WHERE employee_id = ? AND month >= ? ORDER BY month, sort, id');
    $st->execute([$id, $thang]);
    $theoThang = [];
    foreach ($st->fetchAll() as $r) $theoThang[$r['month']][] = $r;
    /* Mỗi tháng đổi đúng MỘT dòng — đang có sẵn dòng gõ tay thì dùng lại nó,
       đổi hết các dòng trùng là trả thâm niên hai lần. */
    $doi = db()->prepare("UPDATE payroll_items SET source = 'hours', qty = 0, rate = ? WHERE id = ?");
    foreach ($theoThang as $ds) {
      $chon = null;
      foreach ($ds as $r) if (shLaThamNienTay($r)) { $chon = $r; break; }
      if (!$chon) foreach (shBoDongTrung($ds, true) as $r) if ($r['source'] === 'tn') { $chon = $r; break; }
      if ($chon) $doi->execute([(float)($nv['seniority'] ?? 0), (int)$chon['id']]);
    }
    db()->prepare("DELETE FROM payroll_items WHERE employee_id = ? AND month >= ? AND source = 'cc'")->execute([$id, $thang]);
  }
  if ($dt !== (int)$cu['training'] || $sd !== (string)$cu['start_date'] || $giu !== (int)$cu['level_hold'])
    shAudit($nguoiSua, 'employee_contract', "nv$id đào tạo=$dt chính thức=$sd giữ=$giu");
}

/* Đổi mức thâm niên của một người: ghi vào hồ sơ, và sửa luôn dòng "Thâm
   niên" trong bảng lương từ tháng này trở đi (tháng cũ đã trả, giữ nguyên).
   Tháng này đã có bảng lương mà chưa có dòng thâm niên thì thêm vào. */
function shDatThamNien(int $eid, float $muc): void {
  $pdo = db();
  $pdo->prepare('UPDATE employees SET seniority = ? WHERE id = ?')->execute([$muc, $eid]);
  $thang = date('Y-m');
  /* Người theo hợp đồng (có ngày chính thức / đang đào tạo) thì thâm niên tự
     tính theo Level — chỉ cất số vào hồ sơ. Thêm dòng gõ tay vào nữa là trả
     thâm niên hai lần (từng dính thật: mỗi lần bấm Lưu đẻ thêm một dòng). */
  $st = $pdo->prepare("SELECT 1 FROM employees WHERE id = ? AND (start_date <> '' OR training = 1)");
  $st->execute([$eid]);
  if ($st->fetchColumn()) return;
  $pdo->prepare("UPDATE payroll_items SET rate = ? WHERE employee_id = ? AND month >= ?
                  AND label = 'Thâm niên' AND source = 'hours'")->execute([$muc, $eid, $thang]);
  if ($muc <= 0) return;
  $st = $pdo->prepare("SELECT COUNT(*), SUM(label = 'Thâm niên' AND source = 'hours'), COALESCE(MAX(sort), 0)
                         FROM payroll_items WHERE employee_id = ? AND month = ?");
  $st->execute([$eid, $thang]);
  [$co, $tn, $sort] = $st->fetch(PDO::FETCH_NUM);
  if ((int)$co > 0 && !(int)$tn)
    $pdo->prepare("INSERT INTO payroll_items (employee_id, month, label, source, department_id, qty, rate, sort, created_at)
                   VALUES (?,?,'Thâm niên','hours',0,0,?,?,?)")->execute([$eid, $thang, $muc, (int)$sort + 1, time()]);
}
