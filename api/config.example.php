<?php
/* Chép file này thành config.php rồi sửa. config.php KHÔNG đưa lên git
   và cũng không cần chép đè mỗi lần cập nhật app — nó là của riêng máy chủ.

   Trên Hostinger: upload cả thư mục api/, rồi tạo api/config.php qua
   File Manager và dán nội dung đã sửa vào.                              */

/* Số điện thoại và PIN của bạn — tài khoản chủ, tạo lần đầu app chạy.
   Tạo mã PIN bằng:  node tools/hash-pin.js
   PIN thật không nằm trong file này, chỉ có mã băm không suy ngược được. */
define('SH_OWNER_PHONE', '0900000000');
define('SH_OWNER_PIN',   'DAN_MA_VAO_DAY');

/* Múi giờ. Để nguyên trừ khi quán ở nước khác — hosting chạy giờ UTC,
   lệch 7 tiếng thì ca tối bị tính sang ngày hôm sau. */
define('SH_TZ', 'Asia/Ho_Chi_Minh');

/* Mã chấm công đổi mỗi bao nhiêu giây. 30 là vừa: đủ ngắn để chụp màn
   hình gửi Zalo cho nhau là hết hạn, đủ dài để gõ kịp 6 số.
   Muốn chặt hơn nữa thì 20; đừng xuống dưới 15, người gõ chậm sẽ bực. */
define('SH_CODE_PERIOD', 30);

/* Ca mở quá số giờ này mà chưa chấm ra thì cron tự đóng và gắn cờ
   NO_CLOCK_OUT cho quản lý xử lý, thay vì để treo làm hỏng báo cáo. */
define('SH_MAX_SHIFT_HOURS', 14);

/* Nơi cất cơ sở dữ liệu. Nếu đặt được ra ngoài public_html thì tốt hơn,
   ví dụ '/home/uXXXXXX/shifthub-data/shifthub.sqlite' — trình duyệt
   không với tới được. Để trống thì nằm trong api/data/. */
// define('SH_DB_FILE', __DIR__ . '/data/shifthub.sqlite');
