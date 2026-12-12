# LHM LaTeX Editor V76

Worker riêng cho ADMIN sửa đề, không thay đổi Worker VIP hoặc D1.

1. Cloudflare Dashboard → Workers & Pages → tạo Worker tên `lhm-latex-editor` trong tài khoản có subdomain `lienminh102.workers.dev`. Thay toàn bộ mã mẫu bằng worker.js (ES module), Deploy. Hoặc dùng `npx wrangler deploy` tại thư mục này trên máy đã đăng nhập Cloudflare.
2. Settings → Variables and Secrets → Add → Secret: ADMIN_SECRET (cùng mã ADMIN đang dùng, tối thiểu 24 ký tự) và GITHUB_TOKEN (fine-grained PAT, chỉ repository pythonminh/luyen-de-vat-ly, Contents Read and write). Không lưu secret trong GitHub hoặc gửi qua chat. Chọn hạn phù hợp và thay token trước khi hết hạn.
3. Deploy. Kiểm tra https://lhm-latex-editor.lienminh102.workers.dev/health: version 76, ready true. Ready chỉ xác nhận secret có mặt, không xác minh token có quyền ghi.
4. Website V76 → ADMIN → AI chuẩn hóa hoặc viết lại lời giải → kiểm tra bản nháp → Duyệt & lưu GitHub ngay → xác nhận một lần. Sau khi Worker báo đã lưu main và gh-pages, giao diện đọc bản theo commit bất biến, khôi phục vị trí, mở lời giải vừa lưu. Nếu đang trình chiếu, mở lại lời giải tại câu hiện hành. Nếu chưa đồng bộ, báo rõ lỗi và không giả báo thành công.

Gemini trực tiếp vẫn hoạt động độc lập; GEMINI_API_KEY (Secret) và GEMINI_MODEL (variable) chỉ cần nếu chọn AI qua Worker. Không cần sửa Worker VIP. Không force push. Giữ phiên bản cũ của đề đã giao. Cần kiểm thử thực tế sau khi deploy, vì kết quả phụ thuộc quyền GitHub, mạng và cấu hình Cloudflare.
