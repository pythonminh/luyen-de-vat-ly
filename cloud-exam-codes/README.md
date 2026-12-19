# LHM Exam Codes — V59 thử nghiệm

Tách riêng khỏi Worker VIP và Worker LaTeX.

## Triển khai
1. Cloudflare Workers & Pages > D1: tạo database riêng `lhm-exam-codes`, chạy toàn bộ `schema.sql` trong D1 Console.
2. Tạo Worker `lhm-exam-codes`, thay mã mẫu bằng `worker.js` (ES modules). Trong Settings/Bindings, gắn database vừa tạo với tên biến `DB`.
3. Settings/Variables and Secrets: tạo Secret `ADMIN_SECRET` giống mật khẩu ADMIN hiện dùng (ít nhất 24 ký tự); không ghi Secret vào GitHub, không gửi qua chat.
4. Deploy, truy cập `https://lhm-exam-codes.lienminh102.workers.dev/health`. Kiểm tra `ready:true`. Nếu subdomain khác, phải cập nhật AC_API trong frontend.
5. Mở `b-v59-codes.html`, Admin đăng nhập như hiện tại, chọn câu, Gửi các câu đã chọn; tích cấp mã đáp án. Quản lý mã tại Admin → Mã đáp án theo đề.
6. Thử trên link mới: chưa nộp không xem được, sau nộp nhập sai/đúng, khóa/mở hoặc đổi mã từ Admin. Mã tách khỏi link, lưu D1 nên dùng được nhiều máy.
7. Chỉ sau kiểm thử thật, mới thay link V59 chính thức. Không ghi đè Worker VIP, Worker LaTeX hoặc xóa dữ liệu cũ.

## Kiểm thử
`node test.mjs` (Node 24, SQLite built-in): kiểm tra xác thực Admin, tạo/list đề, mã sai/đúng, link scope sai, khóa/mở và giới hạn lần thử sai. Đây là mô phỏng D1 bằng SQLite nội bộ, không phải kiểm thử Cloudflare đã deploy.

## Giới hạn
Mã chỉ khóa tính năng hiển thị trên giao diện, không bảo vệ nội dung khỏi người có thể đọc mã LaTeX công khai của GitHub Pages. Không phải hệ thống thi bảo mật tuyệt đối. Chỉ mã của từng link mới có chức năng này; link cũ vẫn sử dụng VIP. Dữ liệu quản lý không chứa thông tin học sinh. Admin đăng nhập qua API VIP hiện có, Worker độc lập xác thực cùng ADMIN_SECRET. Không lưu mã người học qua localStorage; chỉ giữ trong bộ nhớ phiên.
