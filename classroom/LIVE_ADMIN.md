# Lớp học có ADMIN

Chạy `START_ADMIN_LIVE.bat` trên Windows. Mở ngân hàng trên cửa sổ tự mở, tạo đề và bấm Gửi cả đề. Link LAN chỉ dùng cùng mạng. Đường dẫn Internet cần Cloudflare tunnel cố định trỏ port 8766. ADMIN chỉ ở 127.0.0.1:8765, dùng cookie bí mật tạo khi khởi động. Dữ liệu tại `%LOCALAPPDATA%/LopHocThayMinh/live/live.sqlite3`, không ghi vào GitHub. Báo cáo hiện trạng, chi tiết từng câu, CSV và backup SQLite. GitHub Pages công khai vẫn là luyện tập tĩnh, không đồng bộ. Đây không phải nền tảng thi chống gian lận: đáp án có trong học liệu công khai; họ tên do học sinh tự nhập. Giữ máy giáo viên hoạt động để nhận dữ liệu. Kiểm thử: `python -m unittest classroom.test_live_server`.

ADMIN chấm lại từ đáp án nguồn đã đóng băng khi giao đề, không tin điểm gửi từ học sinh. Nếu học sinh mất mạng khi hết giờ, hệ thống giữ câu trả lời cuối đã nhận. Mỗi lần mở đề với tên tự nhập là một lượt làm mới nếu không còn token khôi phục; chưa xác thực danh tính hoặc chống thi hộ.
