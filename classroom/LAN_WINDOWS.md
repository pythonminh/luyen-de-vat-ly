# Chạy nội bộ Windows không cần GitHub Actions

Tải ZIP của nhánh github-pages-classroom, giải nén, cài Python 3.12 và TeX Live. Mở START_LOP_HOC.bat. Lần đầu cần Internet để cài thư viện.
Bấm Chuyển LaTeX, kiểm tra nhật ký và build-report.json (trong thư mục HTML), bấm Khởi động LAN. Học sinh cùng Wi-Fi quét QR. Nếu IP không đúng, dùng ipconfig để tìm IPv4 của Wi-Fi rồi nhập vào ô IP. Cho phép Python qua Windows Firewall trên mạng Private. Không mở cổng Internet.
Chỉ phục vụ HTML, CSS, JS, JSON học liệu và ảnh theo danh sách cho phép; không phục vụ repository, tài khoản, báo cáo hay secrets. Điểm lưu trên trình duyệt, không phải kết quả tập trung. MathJax cần Internet.
Kiểm tra cấu trúc bằng .venv\Scripts\python.exe -m unittest discover -s classroom -p test_lan.py -v.
Có thể xuất bản bằng PUBLISH_HOC_LIEU.bat sau khi duyệt nội dung. Cần Git và quyền push. Chỉ cập nhật nhánh gh-pages, không xóa dữ liệu nguồn. GitHub Pages vẫn cần dịch vụ triển khai của GitHub; không đảm bảo khắc phục lỗi runner. Không chạy Render.
