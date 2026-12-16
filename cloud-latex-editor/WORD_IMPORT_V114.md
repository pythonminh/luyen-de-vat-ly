V114 — Nhập Word vào Kho đề

Kho cá nhân: lưu localStorage lhm-studio-personal-v1, có ảnh raster, mở bộ soạn học liệu đúng bài. Không chia sẻ link thi từ nguồn local. Giới hạn lưu 4 MB; xuất ZIP để sao lưu.

Kho chung: triển khai lại cloud-latex-editor/worker.js trên Cloudflare Worker lhm-latex-editor. Giữ nguyên ADMIN_SECRET, GITHUB_TOKEN, GEMINI_API_KEY, GEMINI_MODEL và các biến hiện có. Health cần version=114, wordImport=true, ready=true. API POST /api/editor/import-word xác thực ADMIN. Chỉ thêm tệp mới và ảnh raster; giữ nguyên đề cũ. Kiểm tra cấu trúc, đáp án và đường dẫn ảnh, tối đa 500 câu, tổng ảnh 4,5 MB. Không nhập dữ liệu học sinh hoặc tài liệu riêng tư vào kho công khai.

Nếu main đã lưu nhưng Pages lỗi: không nhập lại vội; xem path và mainCommit, đồng bộ lại tệp đã lưu để tránh trùng. Nếu Pages báo thành công nhưng chưa triển khai, đợi trạng thái triển khai thành công rồi mở lại trang. Các API sửa câu và phân mức cũ không đổi.
