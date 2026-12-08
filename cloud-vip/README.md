# V24 – Máy chủ VIP trực tuyến (bản chuẩn bị, chưa triển khai)

Không cần Render, không cần bật máy giáo viên sau khi triển khai. Đây là dịch vụ xác thực và kho lời giải riêng, chưa nối với GitHub Pages.

## Triển khai một lần
1. Đăng nhập https://dash.cloudflare.com/ và mở Workers & Pages.
2. Tạo D1 database tên lop-hocthayminh-vip, chạy schema.sql trong Console.
3. Tạo Worker từ worker.js (module JavaScript), thêm D1 binding tên DB. Đặt secret ADMIN_SECRET ít nhất 24 ký tự ngẫu nhiên mạnh trong Settings > Variables and Secrets. Không đưa secret vào GitHub hay chat.
4. Deploy, mở URL Worker /admin. Nhập secret để cấp mã VIP. Mã 48 ký tự ngẫu nhiên, lưu hash trong D1; thời hạn và khóa kiểm tra phía máy chủ.
5. Cung cấp URL Worker (không cung cấp secret) để tích hợp giao diện website. Chưa kích hoạt trên Pages vì chưa biết URL thật.

API: POST /api/vip/login {code}, GET /api/vip/status (Bearer token), POST /api/vip/review {id} (Bearer token), POST /api/vip/logout. Admin nhập dữ liệu lời giải qua dashboard; các câu đã có bản công khai vẫn có thể được đọc từ lịch sử/copy GitHub. Không sử dụng công khai mã/đáp án của học liệu VIP mới. Chưa có di chuyển ngân hàng, chấm điểm online, xác thực thiết bị hay tích hợp UI; chưa chạy trên D1 thật.

Tài liệu: https://developers.cloudflare.com/d1/get-started/
https://developers.cloudflare.com/workers/configuration/secrets/
