# Hướng Dẫn Cài Đặt Web Bài Viết Trên Cloudflare Pages (Miễn Phí)

Hệ thống này chạy trọn gói trên hạ tầng miễn phí của **Cloudflare**:
- **Cloudflare Pages + Pages Functions**: Chạy giao diện web và toàn bộ API đăng nhập, phân quyền, đăng bài (không cần thuê VPS hay cài `npm`).
- **Cloudflare D1 (SQLite)**: Lưu tài khoản, bài viết và metadata ảnh (gói miễn phí 5 GB).
- **Cloudflare R2**: Lưu toàn bộ hình ảnh bài viết (gói miễn phí 10 GB/tháng, miễn phí băng thông). Hệ thống tự động kiểm tra và **xóa các ảnh cũ nhất khi chạm ngưỡng 2 GB** (dọn xuống còn ~1.8 GB) để bạn không bao giờ phát sinh phí.

---

## Tính năng có sẵn trong bộ code
1. **1 tài khoản Admin gốc** tự động tạo từ biến môi trường ngay lần đăng nhập đầu tiên.
2. **Admin cấp tài khoản thường**: Tạo user mới, chọn quyền (*Được đăng bài* hoặc *Chỉ xem*), đổi mật khẩu, khóa/mở khóa hoặc xóa tài khoản.
3. **Bài viết gồm tiêu đề, danh mục, nội dung và 1 hoặc nhiều ảnh**: Ảnh tự động nén sang `.webp` (cạnh dài tối đa 1600px) ngay trên trình duyệt trước khi upload — giúp 2 GB R2 lưu được khoảng **7.000–12.000 ảnh**.
4. **Bảo mật ảnh nội bộ**: Ảnh đọc qua API `/api/images/...` có kiểm tra phiên đăng nhập, người ngoài không mở trộm được link ảnh và bạn không cần cấu hình Public URL cho R2.
5. **Xuất CSV**: Nút xuất danh sách bài viết ra file `.csv` để mở bằng Excel hoặc Google Sheets bất cứ lúc nào.

---

## Bước 1: Đẩy source code lên GitHub (Repo Private)

1. Giải nén file ZIP này ra máy tính.
2. Tạo một Repository mới trên GitHub (khuyên chọn **Private** để bảo mật code).
3. Đẩy toàn bộ các file bên trong thư mục `cf-pages-portal` lên nhánh `main` (đảm bảo thư mục `public/`, `functions/`, `schema.sql`, `wrangler.toml` nằm ngay ở thư mục gốc của repo).

---

## Bước 2: Tạo Database Cloudflare D1 và chạy bảng

1. Đăng nhập [Cloudflare Dashboard](https://dash.cloudflare.com/).
2. Ở menu bên trái, vào **Storage & Databases → D1 SQL Database**.
3. Bấm **Create**, đặt tên ví dụ `portal-db` → bấm **Create**.
4. Mở database `portal-db` vừa tạo, chọn tab **Console**.
5. Mở file `schema.sql` trong bộ code, copy toàn bộ nội dung dán vào ô SQL rồi bấm **Execute** để tạo 3 bảng (`users`, `posts`, `post_images`).

---

## Bước 3: Tạo Bucket lưu ảnh trên Cloudflare R2

1. Ở menu bên trái Cloudflare, vào **R2 Object Storage**.
   *(Nếu lần đầu dùng R2, Cloudflare yêu cầu thêm thẻ Visa/Mastercard hoặc PayPal để xác minh chống spam — gói Free có sẵn 10 GB/tháng, và code đã khóa trần tự dọn ở 2 GB nên chi phí luôn là 0 đồng).*
2. Bấm **Create bucket**, đặt tên ví dụ `portal-images` → bấm **Create bucket**.
3. **Không cần bật Public Access** vì hệ thống đã đọc ảnh trực tiếp qua binding bảo mật.

---

## Bước 4: Kết nối GitHub lên Cloudflare Pages

1. Vào **Workers & Pages → Create → Pages → Connect to Git**.
2. Chọn repo GitHub bạn vừa đẩy ở Bước 1 → bấm **Begin setup**.
3. Điền cấu hình Build như sau:
   - **Project name**: tùy chọn (vd: `cong-bai-viet`)
   - **Production branch**: `main`
   - **Framework preset**: `None`
   - **Build command**: *(để trống)*
   - **Build output directory**: `public`
4. Bấm **Save and Deploy**. Đợi khoảng 30 giây cho lần deploy đầu tiên hoàn tất.

---

## Bước 5: Gắn Binding (D1 + R2) và Biến Môi Trường

Đây là bước quan trọng nhất để web kết nối được với Database và kho ảnh R2:

### 5.1. Gắn Binding cho D1 và R2
Vào project Pages vừa tạo → **Settings → Bindings → Add**:
1. Chọn **D1 database**:
   - **Variable name**: `DB` *(viết hoa đúng chữ `DB`)*
   - **D1 database**: chọn `portal-db`
2. Chọn **R2 bucket**:
   - **Variable name**: `BUCKET` *(viết hoa đúng chữ `BUCKET`)*
   - **R2 bucket**: chọn `portal-images`

### 5.2. Thêm Biến Môi Trường (Variables and Secrets)
Vẫn trong **Settings → Variables and Secrets → Add** (chọn loại **Secret** cho bảo mật):

| Tên biến (Variable name) | Giá trị ví dụ | Giải thích |
| :--- | :--- | :--- |
| `JWT_SECRET` | `mot-chuoi-bi-mat-bat-ky-dai-hon-20-ky-tu-987654` | Khóa bí mật để ký phiên đăng nhập (tự nghĩ chuỗi ngẫu nhiên ≥ 12 ký tự) |
| `ADMIN_USER` | `admin` | Tên đăng nhập tài khoản Admin đầu tiên |
| `ADMIN_PASS` | `Admin@2026!` | Mật khẩu Admin đầu tiên (nên đổi lại ngay trong web sau khi đăng nhập) |

*(Tùy chọn)* Nếu sau này muốn đổi ngưỡng giới hạn ảnh mà không cần sửa code, thêm 2 biến Plaintext:
- `R2_MAX_BYTES`: mặc định `2147483648` (2 GB)
- `R2_TARGET_BYTES`: mặc định `1932735283` (~1.8 GB — mức dọn về khi chạm trần)

---

## Bước 6: Redeploy và sử dụng

1. Sau khi thêm xong Bindings và Variables ở Bước 5, vào tab **Deployments** của project Pages.
2. Ở bản deploy mới nhất, bấm dấu `...` → **Retry deployment** để Cloudflare áp dụng cấu hình mới.
3. Mở đường link `https://ten-project.pages.dev` của bạn.
4. Đăng nhập bằng `ADMIN_USER` và `ADMIN_PASS` bạn đã đặt ở Bước 5.2 (hệ thống tự động tạo tài khoản Admin vào D1 ngay lần đăng nhập này).
5. Bấm nút **Quản trị** trên thanh menu để:
   - Theo dõi dung lượng R2 hiện tại (`MB / 2.00 GB`).
   - Tạo tài khoản thường cho người khác dùng.
   - Bấm **+ Đăng bài** để thử đăng 1 bài có nhiều ảnh.

---

## Gắn tên miền riêng (Tùy chọn)

1. Vào project Pages → tab **Custom domains → Set up a custom domain**.
2. Nhập tên miền (vd: `noibo.tenmiencuaban.com`) và làm theo hướng dẫn trỏ CNAME. Cloudflare tự cấp chứng chỉ HTTPS miễn phí trong vài phút.

---

## Xử lý lỗi thường gặp

- **Lỗi "Thiếu biến môi trường JWT_SECRET"**: Kiểm tra lại Bước 5.2 và nhớ chạy **Retry deployment** (Bước 6) sau khi lưu biến.
- **Đăng nhập Admin lần đầu báo sai tài khoản**: Đảm bảo bạn đã chạy file `schema.sql` ở Bước 2, đã gắn đúng Binding `DB`, và đã điền `ADMIN_PASS` ở Bước 5.2 rồi Retry deployment.
- **Không thấy ảnh cũ trên bài viết lâu năm**: Khi tổng dung lượng vượt 2 GB, hệ thống tự xóa các ảnh cũ nhất trên R2 để giữ chi phí 0 đồng; bài viết vẫn còn nguyên tiêu đề và nội dung, phần ảnh cũ sẽ hiện thông báo đã dọn dẹp.
