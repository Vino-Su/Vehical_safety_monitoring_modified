/* 本地导出：真正的 Open XML 工作簿与可分页中文 PDF，不依赖远程服务。 */
(function () {
  'use strict';
  var encoder = new TextEncoder();
  var asciiWidths = [207,270,342,467,462,797,710,239,374,374,423,605,238,375,238,334,462,462,462,462,462,462,462,462,462,462,238,238,605,605,605,344,748,684,560,695,739,563,511,729,793,318,312,666,526,896,758,772,544,772,628,465,607,753,711,972,647,620,607,374,333,374,606,500,239,417,503,427,529,415,264,444,518,241,230,495,228,793,527,524,524,504,338,336,277,517,450,652,466,452,407,370,258,370,605];
  function xml(value) {
    return String(value == null ? '' : value).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
  }
  function crc32(bytes) {
    var crc = 0xffffffff;
    bytes.forEach(function (byte) {
      crc ^= byte;
      for (var n = 0; n < 8; n++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    });
    return (crc ^ 0xffffffff) >>> 0;
  }
  function header(length, fields) {
    var bytes = new Uint8Array(length), view = new DataView(bytes.buffer);
    fields.forEach(function (f) { if (f[2] === 2) view.setUint16(f[0], f[1], true); else view.setUint32(f[0], f[1], true); });
    return bytes;
  }
  function zip(files) {
    var parts = [], directory = [], offset = 0, dirSize = 0;
    Object.keys(files).forEach(function (name) {
      var path = encoder.encode(name), data = encoder.encode(files[name]), crc = crc32(data);
      var local = header(30, [[0,0x04034b50,4],[4,20,2],[6,0x0800,2],[12,0x21,2],[14,crc,4],[18,data.length,4],[22,data.length,4],[26,path.length,2]]);
      var central = header(46, [[0,0x02014b50,4],[4,20,2],[6,20,2],[8,0x0800,2],[14,0x21,2],[16,crc,4],[20,data.length,4],[24,data.length,4],[28,path.length,2],[42,offset,4]]);
      parts.push(local,path,data); directory.push(central,path);
      offset += local.length + path.length + data.length; dirSize += central.length + path.length;
    });
    return new Blob(parts.concat(directory, [header(22, [[0,0x06054b50,4],[8,Object.keys(files).length,2],[10,Object.keys(files).length,2],[12,dirSize,4],[16,offset,4]])]), { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  }
  function column(index) {
    var result = '';
    for (index++; index; index = Math.floor((index - 1) / 26)) result = String.fromCharCode(65 + (index - 1) % 26) + result;
    return result;
  }
  function xlsx(headers, rows) {
    var data = [headers].concat(rows), ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
    var sheet = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="' + ns + '"><dimension ref="A1:' + column(headers.length-1) + data.length + '"/><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="' + headers.length + '" width="24" customWidth="1"/></cols><sheetData>';
    data.forEach(function (row, r) {
      sheet += '<row r="' + (r+1) + '">';
      row.forEach(function (value, c) {
        var ref = column(c) + (r+1), style = r === 0 ? ' s="1"' : '';
        if (typeof value === 'number' && Number.isFinite(value)) sheet += '<c r="' + ref + '"' + style + '><v>' + value + '</v></c>';
        else sheet += '<c r="' + ref + '" t="inlineStr"' + style + '><is><t xml:space="preserve">' + xml(value) + '</t></is></c>';
      });
      sheet += '</row>';
    });
    sheet += '</sheetData><autoFilter ref="A1:' + column(headers.length-1) + data.length + '"/></worksheet>';
    return zip({
      '[Content_Types].xml': '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>',
      '_rels/.rels': '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
      'xl/workbook.xml': '<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="' + ns + '" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="评估报告（演示）" sheetId="1" r:id="rId1"/></sheets></workbook>',
      'xl/_rels/workbook.xml.rels': '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>',
      'xl/styles.xml': '<?xml version="1.0" encoding="UTF-8"?><styleSheet xmlns="' + ns + '"><fonts count="2"><font><sz val="11"/><name val="Microsoft YaHei"/></font><font><b/><sz val="11"/><name val="Microsoft YaHei"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE6F4FF"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>',
      'xl/worksheets/sheet1.xml': sheet
    });
  }
  function hexText(text) {
    var result = '';
    for (var i = 0; i < text.length; i++) result += text.charCodeAt(i).toString(16).padStart(4,'0');
    return '<' + result + '>';
  }
  function wrap(lines) {
    var output = [];
    lines.forEach(function (line) {
      var text = '', width = 0;
      for (var char of String(line)) {
        var code = char.charCodeAt(0), size = code >= 32 && code <= 126 ? asciiWidths[code - 32] : 1000;
        if (width + size > 50000 || char === '\n') { output.push(text); text = ''; width = 0; if (char === '\n') continue; }
        text += char; width += size;
      }
      output.push(text);
    });
    return output;
  }
  function pdf(lines) {
    var text = wrap(lines), pageCount = Math.ceil(text.length / 48) || 1;
    var objects = ['', '<< /Type /Catalog /Pages 2 0 R >>', ''];
    // PDF 标准中文复合字体，使用 Unicode CMap，保留可搜索的中文文字。
    objects[3] = '<< /Type /Font /Subtype /Type0 /BaseFont /STSong-Light /Encoding /UniGB-UCS2-H /DescendantFonts [4 0 R] >>';
    objects[4] = '<< /Type /Font /Subtype /CIDFontType0 /BaseFont /STSong-Light /CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 4 >> /FontDescriptor 5 0 R /DW 1000 /W [1 [' + asciiWidths.join(' ') + ']] >>';
    objects[5] = '<< /Type /FontDescriptor /FontName /STSong-Light /Flags 6 /FontBBox [0 -200 1000 900] /ItalicAngle 0 /Ascent 880 /Descent -120 /CapHeight 880 /StemV 80 >>';
    var pages = [];
    for (var p = 0; p < pageCount; p++) {
      var id = objects.length, content = 'BT /F1 10 Tf 42 792 Td 14 TL\n';
      text.slice(p*48, (p+1)*48).forEach(function (line,i) { content += (i ? 'T*\n' : '') + hexText(line) + ' Tj\n'; });
      content += 'ET\nBT /F1 9 Tf 42 32 Td ' + hexText('演示数据 | ' + (p+1) + ' / ' + pageCount) + ' Tj ET';
      pages.push(id);
      objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /Font << /F1 3 0 R >> >> /Contents ' + (id+1) + ' 0 R >>');
      objects.push('<< /Length ' + content.length + ' >>\nstream\n' + content + '\nendstream');
    }
    objects[2] = '<< /Type /Pages /Count ' + pageCount + ' /Kids [' + pages.map(function (id) { return id + ' 0 R'; }).join(' ') + '] >>';
    var output = '%PDF-1.4\n', offsets = [0];
    for (var n = 1; n < objects.length; n++) { offsets.push(output.length); output += n + ' 0 obj\n' + objects[n] + '\nendobj\n'; }
    var start = output.length;
    output += 'xref\n0 ' + objects.length + '\n0000000000 65535 f \n';
    offsets.slice(1).forEach(function (offset) { output += String(offset).padStart(10,'0') + ' 00000 n \n'; });
    output += 'trailer\n<< /Size ' + objects.length + ' /Root 1 0 R >>\nstartxref\n' + start + '\n%%EOF\n';
    return new Blob([output], { type: 'application/pdf' });
  }
  window.EvaluationFiles = { xlsx: xlsx, pdf: pdf };
})();
