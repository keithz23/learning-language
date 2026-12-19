# Offline Language Learning Hub

Ứng dụng học ngôn ngữ **offline-first** cho **tiếng Anh** và **tiếng Trung phồn thể (Đài Loan)**, giải thích bằng tiếng Việt. Chạy hoàn toàn trên máy: không backend, không tài khoản, không cloud, không telemetry, không API trả phí, **không có quyền INTERNET**. Android trước (Expo / React Native), macOS sau.

> Trạng thái: Phase 11 hoàn tất ở mức kỹ thuật. **Nội dung học hiện đều là bản nháp chưa được người duyệt (0 đã duyệt)**, nên chưa có bản phát hành. Chi tiết: [`docs/STATUS.md`](docs/STATUS.md).

## Tính năng

- **Từ điển offline** tra cứu tiếng Anh và tiếng Trung, tách từ, biến thể, xếp hạng kết quả.
- **Ôn từ vựng bằng FSRS**, bộ thẻ, hàng đợi học, tách lịch ôn riêng cho ngữ pháp.
- **Đọc & immersion**: bài đọc, chạm để tra từ, câu hỏi đọc hiểu.
- **Nghe, dictation, shadowing**: TTS của nền tảng, micro chỉ bật khi bấm Record.
- **Ngữ pháp & bài tập**: 8 loại bài tập (trắc nghiệm, điền khuyết, sắp xếp, tìm lỗi, sửa câu, ghép cặp, viết lại, đặt câu), Sổ tay lỗi sai, mức thành thạo.
- **Lộ trình có cấu trúc**: Goal → Path → Level → Unit → Lesson → Activity → Assessment; unit gộp từ vựng, ngữ pháp, đọc, nghe, nói, viết và bài kiểm tra cuối unit.
- **Kế hoạch hằng ngày** xác định, có lý do cho từng mục, chỉnh được số phút, ưu tiên từng ngôn ngữ, tạm dừng, ngày mục tiêu.
- **Quản lý pack nội dung**: nhập, thay thế, xóa an toàn, tự phục hồi cài dở dang; dữ liệu học của người dùng luôn được giữ.

## Cấu trúc kho

| Thư mục | Nội dung |
|---|---|
| `app/` | Ứng dụng Expo SDK 56 / React Native 0.85 / TypeScript (`src/app` màn hình, `src/lib` logic, `tests`) |
| `etl/` | Pipeline Python 3.14 (chỉ thư viện chuẩn): nhập dữ liệu, build và kiểm pack, review server |
| `data/schema/` | Schema SQLite của các pack và migration của `user.sqlite` |
| `curriculum/` | Bản nháp nội dung do dự án viết: starter list, bài đọc, ngữ pháp, unit (`paths/`) |
| `taxonomy/`, `raw/`, `staging/`, `processed/` | Dữ liệu nguồn bất biến, dữ liệu trung gian và đầu ra đã xử lý (không commit dữ liệu lớn) |
| `tests/` | Test Python |
| `docs/` | Trạng thái, quyết định, hợp đồng dữ liệu, nguồn, review nội dung, checklist thiết bị |
| `dist/` | APK và pack preview (git bỏ qua) |

## Kiến trúc dữ liệu

Nội dung nằm trong các **pack có thể thay thế**, tách khỏi `user.sqlite` ghi được. Cập nhật nội dung không bao giờ ghi đè dữ liệu người dùng.

| Pack | File | Vai trò |
|---|---|---|
| dictionary | SQLite từ điển | từ vựng, nghĩa, phát âm |
| learning | SQLite | danh sách học theo chủ đề |
| reading | `reading.sqlite` | bài đọc, câu hỏi |
| audio | `audio.sqlite` | clip âm thanh |
| grammar | `grammar.sqlite` | khái niệm ngữ pháp và bài tập |
| curriculum | `curriculum.sqlite` | cấu trúc lộ trình; chỉ tham chiếu id sang các pack khác, không chép nội dung |

Mỗi pack có `manifest.json` với kiểm tra size và sha256. Pack production chỉ chứa nội dung **đã duyệt**; pack preview được gắn nhãn UNREVIEWED và bị cổng bundle từ chối. Xem [`docs/DATA_CONTRACT.md`](docs/DATA_CONTRACT.md).

## Bắt đầu

Yêu cầu: macOS arm64, Node 22, Python 3.14, Android SDK và JDK 21 cho bản build.

```bash
cd app && npm install
```

Chạy test và kiểm kiểu của app:

```bash
cd app && npm test && npx tsc --noEmit
```

Chạy test Python:

```bash
python3 -m unittest discover -s tests
```

Build APK release (chỉ build local, không EAS):

```bash
cd app/android && JAVA_HOME=~/Library/Java/JavaVirtualMachines/jbr-21.0.11/Contents/Home ./gradlew --offline assembleRelease -PreactNativeArchitectures=arm64-v8a
```

## Làm việc với nội dung (ETL)

```bash
python3 -m etl.cli --help
python3 -m etl.cli units validate --dictionary <thư mục từ điển> --reading-pack <thư mục reading pack>
python3 -m etl.cli units build --preview --dictionary … --reading-pack … --grammar-pack … --store <tmp> --pack-id curriculum-draft-preview --pack-version <yyyymmdd>
python3 -m etl.cli grammar validate
```

Các nhóm lệnh chính: `grammar`, `units` (curriculum), `reading`, `audio`, `review`. Công cụ review mở một trang web local (`/reading`, `/audio`, `/grammar`, `/curriculum`) để người duyệt phê duyệt từng facet; phê duyệt gắn hash với nội dung, sửa file sau đó sẽ làm mất phê duyệt. **Không có gì tự động được duyệt**; nội dung do AI hỗ trợ viết luôn ở trạng thái pending cho tới khi một người có tên duyệt.

## Nguyên tắc bất biến

- Dữ liệu thô bất biến; không tải hàng loạt khi chưa được duyệt từng mục.
- Không bịa bản dịch, cấp độ, ví dụ, phát âm, cách tách chữ, nét bút hay nguồn gốc đề thi.
- Không gắn nhãn CEFR/TOEIC/TOCFL/TBCL chính thức cho cấp độ tự biên soạn ("Foundation 1–3", "Starter (curated)").
- Không bundle dữ liệu thiếu quyền phân phối: danh sách TBCL, TOCFL và bản sao của chúng (ví dụ ivankra/tocfl) bị cấm; văn bản MOE CC BY-ND chỉ dùng nguyên văn.
- Không đưa dữ liệu cá nhân hay kho ngữ liệu lớn vào git. Không có LLM hay Whisper trong APK mặc định, không tích hợp LLM lúc chạy.
- Không push, phát hành hay hành động phá hủy khi chưa được cho phép.

## Tài liệu

- [`docs/STATUS.md`](docs/STATUS.md): tiến độ và bằng chứng đã kiểm
- [`docs/DECISIONS.md`](docs/DECISIONS.md), [`docs/BACKLOG.md`](docs/BACKLOG.md)
- [`docs/roadmap/updated-roadmap.md`](docs/roadmap/updated-roadmap.md): thứ tự các phase
- [`docs/CURRICULUM.md`](docs/CURRICULUM.md): lộ trình, unit, Path Engine, quản lý pack
- [`docs/GRAMMAR.md`](docs/GRAMMAR.md), [`docs/EXERCISES.md`](docs/EXERCISES.md), [`docs/PLAN_AND_MISTAKES.md`](docs/PLAN_AND_MISTAKES.md)
- [`docs/LISTENING.md`](docs/LISTENING.md), [`docs/DICTATION.md`](docs/DICTATION.md), [`docs/AUDIO_PACKS.md`](docs/AUDIO_PACKS.md)
- [`docs/CONTENT_REVIEW.md`](docs/CONTENT_REVIEW.md): quy trình và checklist cho người duyệt
- [`docs/DATA_CONTRACT.md`](docs/DATA_CONTRACT.md), [`docs/SOURCES.json`](docs/SOURCES.json): hợp đồng dữ liệu và nguồn
- [`docs/reviews/device-verification-checklist.md`](docs/reviews/device-verification-checklist.md): kiểm tra trên thiết bị (thiết bị thật và TalkBack chưa chạy)
- [`AGENTS.md`](AGENTS.md), [`MASTER_PROMPT.md`](MASTER_PROMPT.md): quy tắc làm việc và phạm vi phase

## Giấy phép

Chưa đặt. Giấy phép phân phối nội dung do chủ dự án quyết định trước khi phát hành.
