# Lớp học có ADMIN

Chạy `START_ADMIN_LIVE.bat` trên Windows. Mở ngân hàng trên cửa sổ tự mở, tạo đề và bấm Gửi cả đề. Link LAN chỉ dùng cùng mạng. Đường dẫn Internet cần Cloudflare tunnel cố định trỏ port 8766. ADMIN chỉ ở 127.0.0.1:8765, dùng cookie bí mật tạo khi khởi động. Dữ liệu tại `%LOCALAPPDATA%/LopHocThayMinh/live/live.sqlite3`, không ghi vào GitHub. Báo cáo hiện trạng, chi tiết từng câu, CSV và backup SQLite. GitHub Pages công khai vẫn là luyện tập tĩnh, không đồng bộ. Đây không phải nền tảng thi chống gian lận: đáp án có trong học liệu công khai; họ tên do học sinh tự nhập. Giữ máy giáo viên hoạt động để nhận dữ liệu. Kiểm thử: `python -m unittest classroom.test_live_server`.

ADMIN chấm lại từ đáp án nguồn đã đóng băng khi giao đề, không tin điểm gửi từ học sinh. Nếu học sinh mất mạng khi hết giờ, hệ thống giữ câu trả lời cuối đã nhận. Mỗi lần mở đề với tên tự nhập là một lượt làm mới nếu không còn token khôi phục; chưa xác thực danh tính hoặc chống thi hộ.

## Khách và VIP
ADMIN chọn đề rồi tạo mã VIP 24 ký tự dùng một lần, gửi riêng học viên. Khách để trống mã. Trước nộp, API không gửi đáp án/lời giải/raw; sau nộp khách chỉ nhận tổng điểm, VIP nhận đề và lời giải. Nâng cấp SQLite bổ sung cột role không xóa dữ liệu. Đây là quyền theo từng lượt làm, không phải tài khoản VIP lâu dài. Ngân hàng đã công khai ở GitHub Pages vẫn có thể tìm được lời giải; dùng đề riêng chưa công khai nếu cần bảo mật nội dung.

## Hình TikZ
Cài TeX Live (xelatex/pdflatex trong PATH). Chọn câu rồi bấm Biên dịch hình; khi giao đề, máy chủ tự biên dịch hình chưa có. Ảnh PNG được lưu trong thư mục figures bên cạnh SQLite, không đổi LaTeX gốc. Đề có TikZ chưa biên dịch được sẽ không được giao; hình lời giải lỗi được giữ nguyên mã và báo lỗi. Chỉ biên dịch học liệu tin cậy do giáo viên quản lý. Hình có lệnh phụ thuộc tệp riêng hoặc macro chưa hỗ trợ cần chỉnh nguồn/tiền tố. Không thực thi TeX từ học sinh. Khung hai cột trên màn hình lớn, hình riêng trên điện thoại.

## V12 – Xáo trộn riêng từng lượt
Khi giao đề ADMIN có ba tùy chọn: đảo câu trong từng khối liên tiếp cùng loại, đảo đáp án TN, đảo ý DS (mặc định tắt). Nội dung, số liệu, số lượng và trọng số không thay đổi. Máy chủ lưu snapshot cùng mã đề cá nhân trong SQLite, dùng đúng snapshot khi chấm và khôi phục. Đề cũ không có snapshot tiếp tục dùng đề gốc. ADMIN/CSV có mã đề và thứ tự gốc. Lời giải có bảng đối chiếu ký hiệu nếu phương án đã đảo. Bộ nhận diện tham chiếu và hình chỉ là heuristic, giáo viên cần kiểm tra, tắt đảo với câu phụ thuộc. Mã đề riêng không bảo đảm mọi hoán vị khác nhau; chưa ngăn việc tạo lượt mới bằng tên tự nhập. GitHub Pages tĩnh không có tính năng này.

## V13 – TikZ trên GitHub Pages
Đã công bố hình của câu L12C2B13-79-TN. Các hình chưa xuất bản được báo rõ. Để xuất hàng loạt, dùng bản clone Git (không phải ZIP), cài XeLaTeX và PyMuPDF, chạy `python scripts/sync_bank_web.py --tikz --publish` rồi nhập PUBLISH. Công cụ giữ giao diện công khai, không đưa mã giao diện ADMIN riêng lên Pages; lưu ảnh thành bank-tikz và chỉ mục tikzImages. Không chạy với TeX không tin cậy. Các lỗi macro được báo, không tự thay hình. Chưa xuất hàng loạt toàn bộ ngân hàng.

## V15 – Luyện tập và kiểm tra
Chọn chế độ khi giao đề. Luyện tập: VIP có thể yêu cầu đáp án/lời giải từng câu khi đang làm; kiểm tra: chỉ sau nộp. Khách không có quyền gọi API lời giải. Điểm luyện tập có thể có trợ giúp, không dùng như điểm kiểm tra độc lập. Các đề cũ vẫn theo chế độ kiểm tra. GitHub Pages là học liệu công khai, không có xác thực VIP.


## V17 – Sửa từng câu LaTeX và đồng bộ GitHub

- Trong ngân hàng hoặc khi trình chiếu, chọn **Sửa LaTeX**. Bản nháp lấy đúng khối ex/bt từ tệp học liệu đã xuất bản; không phải số liệu của biến thể.
- **Xem đúng dòng bản gốc** mở snapshot và phạm vi dòng của câu. **Sửa tệp trên GitHub** mở trình sửa tệp trên main (dòng trong main có thể đã đổi). Dùng ID câu hoặc nội dung để tìm, so sánh với bản mới nhất trước khi thay thế. Cần đăng nhập GitHub có quyền ghi.
- Sửa nháp, kiểm tra cấu trúc, sao chép một câu hoặc tải tệp tex. Đây không phải kiểm tra tính đúng của vật lí/toán hoặc biên dịch LaTeX. Không tự động ghi, không dùng token GitHub trên website công khai.
- Trên GitHub chọn Commit changes, ưu tiên nhánh mới và pull request; chỉ sau khi thay đổi được đưa vào main thì công cụ đồng bộ mới đọc được.
- Để cập nhật GitHub Pages: cài Git và Python, mở Terminal rồi clone lần đầu:
  git clone -b github-pages-classroom https://github.com/pythonminh/luyen-de-vat-ly.git
  cd luyen-de-vat-ly
  Chạy SYNC_BANK_WEB.bat và gõ PUBLISH. Nếu muốn đồng bộ cả TikZ, cài XeLaTeX, PyMuPDF rồi chạy python scripts/sync_bank_web.py --tikz --publish.
- Công cụ chỉ xuất học liệu công khai từ main, giữ giao diện công khai và các tệp nguồn phiên bản cũ trên gh-pages. Sau khi Pages triển khai xong, tải lại website. Khởi động lại START_ADMIN_LIVE.bat để tải ngân hàng mới về máy chủ riêng; không thay đổi đề đã giao hoặc SQLite.
- Không chạy đồng bộ bản ZIP vì thiếu .git. Không đưa học liệu VIP riêng tư vào ngân hàng công khai.

## V18 – Phân quyền chỉnh sửa
Khởi động START_ADMIN_LIVE.bat, đặt mật khẩu ADMIN tối thiểu 12 ký tự mỗi lần chạy và đăng nhập tại 127.0.0.1:8765/login. Không đưa mật khẩu lên GitHub. ADMIN chỉ chạy loopback, cookie HttpOnly SameSite Strict, khóa đăng nhập sai trong 60 giây. Trang công khai bỏ trình sửa và nút LaTeX; học liệu công khai vẫn có thể đọc từ kho. Lịch sử bản nháp lưu SQLite theo snapshot gốc, có nút khôi phục vào bản nháp mới; không tự commit hoặc ghi đè đề. Các quyền VIP/khách giữ nguyên. GitHub vẫn xác thực quyền ghi độc lập. Không mở tunnel đến port ADMIN 8765.

## V19 – VIP mới xem lời giải
GitHub Pages chỉ có giao diện khách, không hiện đáp án, lời giải, báo cáo đúng/sai; khi nộp bài chỉ hiện tổng điểm tính tại thiết bị. Đây là khóa giao diện, không phải bảo mật dữ liệu vì nguồn công khai còn chứa đáp án. Máy chủ ADMIN chỉ cấp lời giải cho VIP đã xác thực bằng mã riêng của đề (luyện tập: xem từng câu; kiểm tra: sau nộp); khách chỉ nhận tổng điểm từ API. ADMIN đăng nhập xem bình thường. Link tĩnh không được dùng để truy cập lời giải trên máy chủ riêng. Muốn bảo mật thực sự, chuyển học liệu VIP chưa công bố vào nơi riêng tư; nội dung đã xuất bản có thể vẫn tồn tại trong lịch sử, bản sao hoặc cache. Không đổi quyền repo, không xóa nguồn, không thay đổi dữ liệu cũ.

## V23 – Nhập mã VIP trong bài làm
Mã VIP riêng theo đề có thể nhập lúc bắt đầu, khi bấm nút bị khóa hoặc sau khi nộp với tư cách khách. Máy chủ kiểm tra và tiêu thụ mã trong giao dịch SQLite, nâng quyền lượt hiện tại; không đổi đề, điểm đã nộp hoặc thời hạn. Chế độ kiểm tra vẫn chỉ xem sau nộp. GitHub Pages không có API VIP; học viên phải mở link ADMIN đúng đề.

## Khắc phục không mở được ADMIN
Giải nén toàn bộ ZIP, chạy START_ADMIN_LIVE.bat. Bản mới dùng Python đã cài hoặc launcher py, chỉ cài thư viện khi thiếu. Nếu không tải được ngân hàng GitHub, dùng cache cũ hoặc ngân hàng đi kèm ZIP khi chưa có cache. Bản đi kèm có thể cũ hơn ngân hàng công khai. Chờ dòng [4/4] rồi mở http://127.0.0.1:8765/login. Mật khẩu tự đặt mỗi lần chạy, ít nhất 12 ký tự, không hiện ký tự trong cửa sổ đen khi nhập. Nếu lỗi, chụp cửa sổ đen (không chụp mật khẩu). Không xóa SQLite hay thư mục dữ liệu.
