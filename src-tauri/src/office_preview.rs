use std::fs::{self, File};
use std::io::Read;
use std::path::Path;

use calamine::{open_workbook_auto, Data, Reader};
use quick_xml::events::Event;
use quick_xml::Reader as XmlReader;

use crate::models::{ExcelSheetPreview, OfficePreview};

const MAX_OFFICE_BYTES: u64 = 20 * 1024 * 1024;
const MAX_EXCEL_ROWS: usize = 500;
const MAX_EXCEL_COLS: usize = 100;
const MAX_AI_CHARS: usize = 24_000;

fn office_error(total_bytes: u64, message: impl Into<String>) -> OfficePreview {
    OfficePreview {
        kind: "error".to_string(),
        total_bytes,
        sheets: Vec::new(),
        markdown: None,
        ai_text: None,
        truncated: false,
        error: Some(message.into()),
    }
}

fn format_excel_cell(cell: &Data) -> String {
    match cell {
        Data::Empty => String::new(),
        Data::String(s) => s.replace('\r', ""),
        Data::Float(f) => {
            if f.fract() == 0.0 && f.abs() < 1e15 {
                format!("{:.0}", f)
            } else {
                f.to_string()
            }
        }
        Data::Int(i) => i.to_string(),
        Data::Bool(b) => if *b { "TRUE" } else { "FALSE" }.to_string(),
        other => other.to_string(),
    }
}

fn parse_excel_preview(path: &Path, total_bytes: u64) -> OfficePreview {
    let mut workbook = match open_workbook_auto(path) {
        Ok(wb) => wb,
        Err(e) => return office_error(total_bytes, format!("Không thể mở tệp Excel: {}", e)),
    };

    let sheet_names = workbook.sheet_names();
    let mut sheets = Vec::with_capacity(sheet_names.len());
    let mut any_truncated = false;

    for name in &sheet_names {
        let Ok(range) = workbook.worksheet_range(name) else {
            continue;
        };
        let total_rows = range.height();
        let total_cols = range.width();
        let row_limit = total_rows.min(MAX_EXCEL_ROWS);
        let col_limit = total_cols.min(MAX_EXCEL_COLS);
        let sheet_truncated = total_rows > MAX_EXCEL_ROWS || total_cols > MAX_EXCEL_COLS;
        if sheet_truncated {
            any_truncated = true;
        }

        let mut rows = Vec::with_capacity(row_limit);
        for row in range.rows().take(row_limit) {
            let mut row_cells = Vec::with_capacity(col_limit);
            for cell in row.iter().take(col_limit) {
                row_cells.push(format_excel_cell(cell));
            }
            rows.push(row_cells);
        }

        sheets.push(ExcelSheetPreview {
            name: name.clone(),
            rows,
            total_rows,
            total_cols,
            truncated: sheet_truncated,
        });
    }

    if sheets.is_empty() {
        return office_error(total_bytes, "Tệp Excel không có sheet dữ liệu nào.");
    }

    let mut ai_buf = String::new();
    let names_line = sheets
        .iter()
        .map(|s| s.name.as_str())
        .collect::<Vec<_>>()
        .join(", ");
    ai_buf.push_str(&format!("Danh sách Sheet ({}): {}\n\n", sheets.len(), names_line));

    for sheet in sheets.iter().take(3) {
        ai_buf.push_str(&format!(
            "=== Sheet: {} ({} dòng x {} cột) ===\n",
            sheet.name, sheet.total_rows, sheet.total_cols
        ));
        for row in sheet.rows.iter().take(60) {
            ai_buf.push_str(&row.join("\t"));
            ai_buf.push('\n');
        }
        ai_buf.push('\n');
    }

    let ai_text: String = ai_buf.chars().take(MAX_AI_CHARS).collect();

    OfficePreview {
        kind: "excel".to_string(),
        total_bytes,
        sheets,
        markdown: None,
        ai_text: Some(ai_text),
        truncated: any_truncated,
        error: None,
    }
}

fn heading_prefix(style: &str) -> Option<&'static str> {
    let lower = style.to_ascii_lowercase();
    if lower == "title" || lower == "heading1" || lower == "heading 1" {
        Some("# ")
    } else if lower == "subtitle" || lower == "heading2" || lower == "heading 2" {
        Some("## ")
    } else if lower == "heading3" || lower == "heading 3" {
        Some("### ")
    } else if lower == "heading4" || lower == "heading 4" {
        Some("#### ")
    } else if lower == "heading5" || lower == "heading 5" {
        Some("##### ")
    } else if lower == "heading6" || lower == "heading 6" {
        Some("###### ")
    } else {
        None
    }
}

fn escape_md_cell(s: &str) -> String {
    s.trim().replace('|', "\\|").replace('\n', "<br>")
}

fn render_md_table(rows: &[Vec<String>]) -> String {
    let col_count = rows.iter().map(|r| r.len()).max().unwrap_or(0);
    if col_count == 0 || rows.is_empty() {
        return String::new();
    }

    let mut out = String::new();
    let format_row = |row: &[String]| -> String {
        let mut line = String::from("|");
        for i in 0..col_count {
            let cell = row.get(i).map(|s| escape_md_cell(s)).unwrap_or_default();
            line.push(' ');
            line.push_str(&cell);
            line.push_str(" |");
        }
        line
    };

    out.push_str(&format_row(&rows[0]));
    out.push('\n');
    out.push('|');
    for _ in 0..col_count {
        out.push_str(" --- |");
    }
    for row in rows.iter().skip(1) {
        out.push('\n');
        out.push_str(&format_row(row));
    }
    out
}

fn parse_docx_xml_to_markdown(xml: &str) -> String {
    let mut reader = XmlReader::from_str(xml);
    reader.config_mut().trim_text(false);

    let mut blocks: Vec<String> = Vec::new();
    let mut in_table = false;
    let mut table_rows: Vec<Vec<String>> = Vec::new();
    let mut current_row: Vec<String> = Vec::new();
    let mut in_cell = false;
    let mut cell_paragraphs: Vec<String> = Vec::new();

    let mut in_para = false;
    let mut para_text = String::new();
    let mut para_style = String::new();
    let mut para_is_list = false;
    let mut in_text = false;

    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                let name = e.local_name();
                match name.as_ref() {
                    b"tbl" => {
                        in_table = true;
                        table_rows.clear();
                    }
                    b"tr" if in_table => {
                        current_row.clear();
                    }
                    b"tc" if in_table => {
                        in_cell = true;
                        cell_paragraphs.clear();
                    }
                    b"p" => {
                        in_para = true;
                        para_text.clear();
                        para_style.clear();
                        para_is_list = false;
                    }
                    b"numPr" if in_para => {
                        para_is_list = true;
                    }
                    b"pStyle" if in_para => {
                        for attr in e.attributes().flatten() {
                            if attr.key.local_name().as_ref() == b"val" {
                                if let Ok(v) = attr.unescape_value() {
                                    para_style = v.into_owned();
                                }
                            }
                        }
                    }
                    b"t" | b"delText" if in_para => {
                        in_text = true;
                    }
                    _ => {}
                }
            }
            Ok(Event::Empty(e)) => {
                let name = e.local_name();
                match name.as_ref() {
                    b"pStyle" if in_para => {
                        for attr in e.attributes().flatten() {
                            if attr.key.local_name().as_ref() == b"val" {
                                if let Ok(v) = attr.unescape_value() {
                                    para_style = v.into_owned();
                                }
                            }
                        }
                    }
                    b"numPr" if in_para => {
                        para_is_list = true;
                    }
                    b"tab" if in_para => {
                        para_text.push('\t');
                    }
                    b"br" | b"cr" if in_para => {
                        para_text.push('\n');
                    }
                    _ => {}
                }
            }
            Ok(Event::Text(e)) if in_text && in_para => {
                if let Ok(t) = e.unescape() {
                    para_text.push_str(&t);
                }
            }
            Ok(Event::End(e)) => {
                let name = e.local_name();
                match name.as_ref() {
                    b"t" | b"delText" => {
                        in_text = false;
                    }
                    b"p" if in_para => {
                        in_para = false;
                        in_text = false;
                        let trimmed = para_text.trim();
                        if !trimmed.is_empty() {
                            if in_cell {
                                cell_paragraphs.push(trimmed.to_string());
                            } else if let Some(prefix) = heading_prefix(&para_style) {
                                blocks.push(format!("{}{}", prefix, trimmed));
                            } else if para_is_list {
                                blocks.push(format!("- {}", trimmed));
                            } else {
                                blocks.push(trimmed.to_string());
                            }
                        }
                    }
                    b"tc" if in_table => {
                        in_cell = false;
                        current_row.push(cell_paragraphs.join("\n"));
                    }
                    b"tr" if in_table => {
                        if !current_row.is_empty() {
                            table_rows.push(std::mem::take(&mut current_row));
                        }
                    }
                    b"tbl" if in_table => {
                        in_table = false;
                        let md_tbl = render_md_table(&table_rows);
                        if !md_tbl.is_empty() {
                            blocks.push(md_tbl);
                        }
                        table_rows.clear();
                    }
                    _ => {}
                }
            }
            Ok(Event::Eof) => break,
            Err(_) => break,
            _ => {}
        }
    }

    blocks.join("\n\n")
}

fn parse_docx_preview(path: &Path, total_bytes: u64) -> OfficePreview {
    let file = match File::open(path) {
        Ok(f) => f,
        Err(e) => return office_error(total_bytes, format!("Không thể mở tệp Word: {}", e)),
    };
    let mut archive = match zip::ZipArchive::new(file) {
        Ok(a) => a,
        Err(e) => return office_error(total_bytes, format!("Tệp .docx không hợp lệ: {}", e)),
    };

    let mut doc_xml = String::new();
    match archive.by_name("word/document.xml") {
        Ok(mut entry) => {
            if let Err(e) = entry.read_to_string(&mut doc_xml) {
                return office_error(total_bytes, format!("Lỗi đọc nội dung Word: {}", e));
            }
        }
        Err(e) => {
            return office_error(
                total_bytes,
                format!("Không tìm thấy word/document.xml trong .docx: {}", e),
            );
        }
    }

    let md = parse_docx_xml_to_markdown(&doc_xml);
    let ai_text: String = md.chars().take(MAX_AI_CHARS).collect();
    let truncated = md.chars().count() > MAX_AI_CHARS;

    OfficePreview {
        kind: "word".to_string(),
        total_bytes,
        sheets: Vec::new(),
        markdown: Some(md),
        ai_text: Some(ai_text),
        truncated,
        error: None,
    }
}

pub fn read_office_preview_sync(path: &Path) -> OfficePreview {
    let meta = match fs::metadata(path) {
        Ok(m) => m,
        Err(e) => return office_error(0, format!("Không thể truy cập tệp: {}", e)),
    };
    if !meta.is_file() {
        return office_error(0, "Đường dẫn không phải tệp tin hợp lệ.");
    }
    let total_bytes = meta.len();
    if total_bytes > MAX_OFFICE_BYTES {
        return OfficePreview {
            kind: "too_large".to_string(),
            total_bytes,
            sheets: Vec::new(),
            markdown: None,
            ai_text: None,
            truncated: true,
            error: None,
        };
    }

    let ext = path
        .extension()
        .map(|e| e.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default();

    match ext.as_str() {
        "xlsx" | "xls" | "xlsm" | "xlsb" | "ods" => parse_excel_preview(path, total_bytes),
        "docx" => parse_docx_preview(path, total_bytes),
        _ => office_error(total_bytes, format!("Định dạng .{} chưa được hỗ trợ xem trước Office.", ext)),
    }
}

#[tauri::command]
pub async fn read_office_preview(path: String) -> Result<OfficePreview, String> {
    tokio::task::spawn_blocking(move || read_office_preview_sync(Path::new(&path)))
        .await
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn make_temp_path(name: &str) -> std::path::PathBuf {
        let ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        std::env::temp_dir().join(format!("xexplorer_office_{}_{}", ts, name))
    }

    #[test]
    fn test_parse_docx_preview_structure() {
        let path = make_temp_path("sample.docx");
        {
            let file = File::create(&path).unwrap();
            let mut zip = zip::ZipWriter::new(file);
            let opts = zip::write::SimpleFileOptions::default();
            zip.start_file("word/document.xml", opts).unwrap();
            let xml = r#"<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p>
      <w:pPr><w:pStyle w:val="Heading1"/></w:pPr>
      <w:r><w:t>Báo cáo Quý 4</w:t></w:r>
    </w:p>
    <w:p>
      <w:r><w:t>Đây là đoạn văn mẫu.</w:t></w:r>
    </w:p>
    <w:p>
      <w:pPr><w:numPr><w:ilvl w:val="0"/></w:numPr></w:pPr>
      <w:r><w:t>Mục đầu tiên</w:t></w:r>
    </w:p>
    <w:tbl>
      <w:tr>
        <w:tc><w:p><w:r><w:t>Tên</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>Giá trị</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:p><w:r><w:t>Doanh thu</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>100</w:t></w:r></w:p></w:tc>
      </w:tr>
    </w:tbl>
  </w:body>
</w:document>"#;
            zip.write_all(xml.as_bytes()).unwrap();
            zip.finish().unwrap();
        }

        let res = read_office_preview_sync(&path);
        assert_eq!(res.kind, "word");
        let md = res.markdown.unwrap();
        assert!(md.contains("# Báo cáo Quý 4"));
        assert!(md.contains("Đây là đoạn văn mẫu."));
        assert!(md.contains("- Mục đầu tiên"));
        assert!(md.contains("| Tên | Giá trị |"));
        assert!(md.contains("| --- | --- |"));
        assert!(md.contains("| Doanh thu | 100 |"));

        let _ = fs::remove_file(&path);
    }

    #[test]
    fn test_office_preview_error_for_missing_or_unsupported() {
        let missing = make_temp_path("missing.xlsx");
        let res = read_office_preview_sync(&missing);
        assert_eq!(res.kind, "error");
        assert!(res.error.is_some());

        let txt = make_temp_path("notes.txt");
        fs::write(&txt, b"hello").unwrap();
        let res2 = read_office_preview_sync(&txt);
        assert_eq!(res2.kind, "error");
        let _ = fs::remove_file(&txt);
    }
}
