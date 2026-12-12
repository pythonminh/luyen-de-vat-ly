# LHM LaTeX Editor V68

Worker độc lập, không thay thế Worker VIP và không cần D1.

1. Tạo Worker tên `lhm-latex-editor` trong tài khoản Cloudflare có subdomain lienminh102.workers.dev.
2. Deploy worker.js (ES module) trong thư mục này, hoặc chạy `npx wrangler deploy` tại thư mục này sau khi đăng nhập Wrangler.
3. Settings → Variables and Secrets: thêm **Secret** ADMIN_SECRET (đúng giá trị ADMIN hiện dùng ở Worker VIP) và **Secret** GITHUB_TOKEN (fine-grained PAT chỉ repo pythonminh/luyen-de-vat-ly, Contents read/write). Không commit secret, không gửi qua chat. Đặt token hạn ngắn và xoay vòng.
4. Deploy, kiểm tra GET /health trả version 68, ready true. Sau đó vào trang ngân hàng V68, đăng nhập ADMIN, mở Sửa LaTeX → Cập nhật code. Lần đầu nút đọc nguồn mới nhất; lần tiếp theo ghi thay đổi đã xác nhận. Nếu nguồn bị gộp thì phải chọn đúng câu.

API kiểm tra ADMIN, chỉ cho ghi .tex trong ngan-hang/, đối chiếu SHA và đúng một khối, giữ bản snapshot cũ cho link học sinh, không force push. Ghi main và gh-pages là hai bước riêng; nếu publish lỗi, giao diện báo main đã lưu. Không ghi thử dữ liệu thật trong quá trình cài đặt.

Nếu subdomain khác, sửa latexWorker trong bank-app-v59.js. Không thay đổi Worker VIP đang chạy.

## V69 AI

Deploy lại Worker; đặt Secret GEMINI_API_KEY và biến GEMINI_MODEL là ID model Gemini hỗ trợ generateContent mà tài khoản có quyền sử dụng. /health báo version 69, aiReady. AI chỉ tạo bản nháp, giáo viên phải áp dụng, xem trước và xác nhận ghi. Chỉ gửi khối câu được chọn và yêu cầu biên tập tới Gemini; không gửi token GitHub hoặc dữ liệu học sinh.
