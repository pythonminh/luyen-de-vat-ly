# ADMIN AI phân loại mức độ V91

Trang: https://pythonminh.github.io/luyen-de-vat-ly/?view=bank
Đăng nhập ADMIN → AI gán mức độ hoặc AI mức độ trên từng câu.

6 phạm vi: một câu, câu đã chọn (mặc định), câu theo bộ lọc, bài, chương, toàn bộ ngân hàng.
Mặc định chỉ câu chưa có mức; mọi nhãn có sẵn được coi là đã duyệt và giữ nguyên.
AI xử lý tối đa 20 câu/45.000 ký tự mỗi lượt. Không tự ghi. Dừng, tiếp tục, thử lại, xem trước và duyệt từng câu.
Câu có ảnh ngoài LaTeX cần giáo viên xem và gán thủ công; không giả vờ đọc hình.
Không lưu Gemini key hay ADMIN_SECRET trong GitHub. Chế độ trực tiếp dùng iframe tạm thời với key do ADMIN nhập.

## Worker
Cập nhật Worker lhm-latex-editor (không phải Worker VIP) bằng cloud-latex-editor/worker.js.
Cloudflare Dashboard → Workers & Pages → lhm-latex-editor → Edit code → thay mã ES module → Deploy.
Hoặc chạy npx wrangler deploy từ thư mục cloud-latex-editor với tài khoản đã đăng nhập.
Giữ nguyên ADMIN_SECRET, GITHUB_TOKEN, GEMINI_API_KEY và GEMINI_MODEL. Không đưa secrets vào mã.
Health: https://lhm-latex-editor.lienminh102.workers.dev/health phải báo version 91 và levelClassification true. aiReady true nếu dùng Gemini máy chủ.
V91 có /api/editor/classify-levels và /api/editor/save-levels, kiểm tra ADMIN, SHA nguồn, khối gốc duy nhất, bảo toàn nhãn và nội dung; ghi main theo tệp rồi cập nhật snapshot Pages, giữ link cũ.
Nếu Worker cũ: có thể dùng Gemini trực tiếp để xem trước; lưu từng câu hợp lệ qua endpoint cũ nếu không có hình xuất bản riêng và xác minh được nhãn mới nhất. Câu thiếu lời giải/đáp án hoặc có hình riêng cần V91. Không tự ghi lại khi đã có commit main nhưng Pages chưa đồng bộ.

## Kiểm thử
Đã chạy kiểm tra cú pháp JS và unit test Worker trong môi trường JS: thêm nhãn, thay nhãn khi cho phép, giữ nhãn cũ, từ chối câu trùng, từ chối sai ID AI, kiểm tra parser đọc được mức mới.
Kiểm thử triển khai thật cần ADMIN đăng nhập và Gemini key/Worker có quyền; không chạy AI hoặc sửa dữ liệu thật trong quá trình phát triển.
