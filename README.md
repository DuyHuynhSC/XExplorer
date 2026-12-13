# XExplorer

**XExplorer** là ứng dụng quản lý tệp tin hiện đại dành cho Windows (thay thế Windows Explorer), được xây dựng trên nền tảng **Tauri v2 (Rust backend + React 19 / TypeScript / Tailwind CSS v4)**.

---

## Tính năng nổi bật

### 1. Đa Panel (Multi-Panel Tiling) & Đa Tab (Multi-Tab)
- **Layout linh hoạt:** Chuyển đổi 1-click giữa 1 Panel, 2 Cột (Dọc), 2 Hàng (Ngang), 3 Panel, 4 Panel (2×2) hoặc chia đôi đệ quy tùy ý, kéo resize mượt mà.
- **Quản lý Tab chuyên sâu:** Mở/đóng/nhân đôi/ghim (Pin)/khóa (Lock) tab, kéo thả sắp xếp tab trong panel hoặc kéo tab sang panel khác, click chuột phải để **đổi tên tab inline**, làm nổi bật tab đang focus.
- **Lưu & khôi phục Session / Workspaces:** Tự động ghi nhớ bố cục panel, tab đang mở, độ rộng cột, cỡ chữ và chủ đề (Dark/Light).

### 2. Hệ thống Lọc & Tìm kiếm Chuyên nghiệp
- **Lọc tức thời (Instant Filter):**
  - Hỗ trợ `A;B` (chứa A **hoặc** B) và `!(A;B)` (không chứa A **và** B).
  - **Smart Query:** `ext:ts,rs`, `-ext:map`, `size:>10mb`, `size:1mb..50mb`, `mod:today`, `mod:7d`, `mod:2026/12/13~2026/12/31`, `is:folder`, `is:file`, `is:hidden`.
  - Hỗ trợ đầy đủ chế độ **Glob** (`*.ts, !*.test.ts`) và **Regex**.
  - Bộ lọc nâng cao theo loại file, khoảng kích thước, khoảng ngày (`dateFrom ~ dateTo`), lưu **Filter Presets**.
- **Deep Search:** Tìm kiếm đệ quy đa luồng từ Rust backend, stream kết quả theo batch và hủy tức thì.

### 3. Tích hợp Sâu Windows Shell & Trải nghiệm Explorer
- **Native Windows Explorer Context Menu:** Click phải vào file/folder hoặc vùng trống hiển thị menu ngữ cảnh thật của Windows (bao gồm 7-Zip, WinRAR, VS Code, Open with, Send to, Properties, `Shift + Right-click`), chèn thêm *Open in New Tab*, *Open in Split Pane*, *Quick Preview*.
- **Dung lượng Folder & Kéo thả Cột:** Tính dung lượng folder bất đồng bộ ở nền (có cache & hủy khi đổi thư mục), hỗ trợ sắp xếp folder theo kích thước; kéo thả thay đổi độ rộng các cột (`Loại`, `Kích thước`, `Ngày sửa`, `Thuộc tính`).
- **Tùy biến hiển thị:** Bật/tắt đường kẻ lưới (`Gridlines`), ẩn/hiện file ẩn (`Ctrl+H`), phóng to/thu nhỏ cỡ chữ (`Ctrl + Scroll`), chế độ Dark OLED / Light Mode.
- **Thao tác file & Theo dõi real-time:** Copy/Cut/Paste, Drag & Drop giữa các panel, Rename inline (`F2`), xóa an toàn vào **Recycle Bin**, tự động cập nhật khi thư mục thay đổi.

### 4. Rich Preview Panel
- Xem trước nhanh (`Space`): **Ảnh**, **PDF**, **Code** (syntax highlight), **Text/Log**, **Metadata thư mục**.
- **Markdown Preview chuẩn IDE (Antigravity / GitHub Enhanced):** Hỗ trợ bảng GFM, Task List, Code Block có nút Copy, GitHub Callout Alerts (`[!NOTE]`, `[!TIP]`, `[!WARNING]`, ...), tự resolve ảnh local.

### 5. Công cụ Hệ thống & System Tray
- **Phân tích Dung lượng & Dọn dẹp Ổ C:** Quét nhanh Windows Temp/Update, cache **Node.js** (`npm`, `Yarn`, `pnpm`, `Bun`, `node-gyp`, `Electron`), Dev SDK (`pip`, `uv`, `Cargo`, `NuGet`, `Gradle`, `Maven`, `Go`, `Flutter`), trình duyệt & VS Code, Downloads lớn; Top 100 file lớn nhất; phân tích cây thư mục drill-down; bảo vệ cứng các đường dẫn hệ thống.
- **Kiểm tra Cập nhật App & Driver:** Quét và nâng cấp ứng dụng qua **WinGet**, kiểm tra **Windows Update Driver** & liệt kê PnP Driver đang cài.
- **System Tray:** Thu gọn xuống khay hệ thống khi đóng cửa sổ hoặc bấm nút ẩn, hỗ trợ menu chuột phải truy cập nhanh các công cụ.

### 6. Tích hợp AI Đa Nhà Cung Cấp (Local AI / Gemini / Claude)
- Hỗ trợ **Local AI (OpenAI-Compatible: vLLM, Ollama, LM Studio, LiteLLM)**, **Google Gemini Native**, và **Anthropic Claude Native**.
- Lưu nhiều **AI Profiles** chuyển đổi 1-click và cấu hình **Proxy** linh hoạt (*Bỏ qua Proxy trực tiếp*, *Proxy hệ thống*, *Proxy tùy chỉnh*, bỏ qua lỗi SSL tự ký).
- **4 tính năng AI tích hợp:**
  1. Hỏi-Đáp & Tóm tắt/Giải thích/Tìm lỗi trực tiếp trên file trong **Preview Panel**.
  2. Lọc file bằng tiếng Việt tự nhiên ngay trên **Filter Bar**.
  3. Tư vấn nguồn gốc & mức độ an toàn khi xóa trong **Phân tích Ổ đĩa**.
  4. So sánh 2 file giữa 2 panel (**Dual-Pane AI Diff**).

---

## Phím tắt thông dụng

| Phím tắt | Chức năng |
|---|---|
| `Ctrl + T` / `Ctrl + W` | Mở tab mới / Đóng tab |
| `Ctrl + Tab` / `Ctrl + Shift + Tab` | Chuyển tab tiếp theo / trước |
| `Ctrl + \` / `Ctrl + Shift + \` | Chia dọc / Chia ngang panel |
| `Ctrl + F` / `Ctrl + L` | Focus ô Lọc / ô Địa chỉ |
| `Ctrl + H` | Bật/tắt file & folder ẩn |
| `Ctrl + Scroll` (`Ctrl + =/- /0`) | Phóng to / thu nhỏ / đặt lại cỡ chữ |
| `Space` | Bật/tắt Preview Panel |
| `F2` / `F5` | Đổi tên / Làm mới thư mục |
| `Delete` / `Shift + Delete` | Xóa vào Recycle Bin / Xóa vĩnh viễn |
| `Alt + Left / Right / Up` | Quay lại / Tiến tới / Lên thư mục cha |

---

## Phát triển & Build

### Yêu cầu môi trường
- **Node.js** >= 20
- **Rust** (MSVC toolchain `x86_64-pc-windows-msvc`) & **WebView2 Runtime** (có sẵn trên Windows 10/11)

### Cài đặt & Chạy Development
```powershell
npm.cmd install
npm.cmd run tauri dev
```

### Kiểm thử
```powershell
# Frontend unit tests & build check
npm.cmd test
npm.cmd run build

# Rust backend unit tests
cd src-tauri
cargo test
```

### Build file `.exe` chạy trực tiếp
```powershell
powershell -ExecutionPolicy Bypass -File .\build-release.ps1
```
File thực thi sẽ được xuất ra tại `release\XExplorer.exe`.
