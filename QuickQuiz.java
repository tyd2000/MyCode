
import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.InetSocketAddress;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.Charset;
import java.nio.charset.CharsetDecoder;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * QuickQuiz —— 零依赖 Java 21 题库构建与搜题工具（麒麟操作系统 / 无 Python 环境适用）
 *
 * 常用命令：
 *   java QuickQuiz.java build                  重建 quickquiz.js 与 index.json
 *   java QuickQuiz.java search 关键词1 关键词2   关键词检索
 *   java QuickQuiz.java ask "题干"              题干模糊匹配（支持 --options A=文本）
 *   java QuickQuiz.java html 回顾页.html         解析平台答题回顾 HTML 并核对答案
 *   java QuickQuiz.java serve 8765              本地浏览器搜题页 + /quickquiz.js
 *   java QuickQuiz.java                         交互式搜题
 */
public class QuickQuiz {

    static final Pattern SECTION = Pattern.compile("^(单选题|多选题|判断题)\\s+\\d+道题$");
    static final Pattern OPTION = Pattern.compile("^([A-Za-z])\\s*、\\s*(.*)$");
    static final Pattern ANSWER_MARK = Pattern.compile("答案是[：:]\\s*(.*)$");
    static final Pattern HTML_QUESTION = Pattern.compile("class=\"review-question\"[^>]*>(.*?)</div>", Pattern.DOTALL);
    static final Pattern HTML_TYPE = Pattern.compile("type-tag type-(\\w+)\">([^<]*)");
    static final Pattern HTML_ROW = Pattern.compile("class=\"answer-row\"[^>]*>(.*?)</div>", Pattern.DOTALL);
    static final Pattern HTML_TOKEN = Pattern.compile("answer-choice-token[^>]*>(.*?)</span>", Pattern.DOTALL);
    static final Pattern HTML_OPTION = Pattern.compile(
            "review-option-key\"[^>]*>(.*?)</span>\\s*<span[^>]*class=\"review-option-text\"[^>]*>(.*?)</span>",
            Pattern.DOTALL);
    static final Pattern TAG = Pattern.compile("<[^>]+>");

    public static final class Question {
        public String id;
        public String subject = "";
        public String type = "";
        public String stem = "";
        public String answer = "";      // 逗号分隔的字母，如 "A,B,C" 或 "B"
        public String source = "题库";
        public LinkedHashMap<String, String> options = new LinkedHashMap<>();
        public String normStem = "";
        public Set<String> bigrams = new HashSet<>();
        public List<String> correctTexts = new ArrayList<>();

        public void finish(String idPrefix, int index) {
            id = idPrefix + "-" + String.format("%04d", index);
            normStem = norm(stem);
            bigrams = bigrams(normStem);
            correctTexts.clear();
            for (String letter : answer.split(",")) {
                String v = options.get(letter.trim().toUpperCase(Locale.ROOT));
                if (v != null) correctTexts.add(norm(v));
            }
        }
    }

    public static final class Match {
        public Question q;
        public double score;
        public String mappedLetters;
        public List<String> mappedTexts;
        public int mappedCount;
    }

    public static final class PageQuestion {
        public String stem;
        public String type;
        public String expectedAnswer;
        public LinkedHashMap<String, String> options = new LinkedHashMap<>();
    }

    // ---------------- 文本与编码 ----------------

    static String readText(Path p) throws IOException {
        byte[] b = Files.readAllBytes(p);
        if (b.length >= 3 && (b[0] & 0xFF) == 0xEF && (b[1] & 0xFF) == 0xBB && (b[2] & 0xFF) == 0xBF) {
            return new String(b, 3, b.length - 3, StandardCharsets.UTF_8);
        }
        try {
            CharsetDecoder dec = StandardCharsets.UTF_8.newDecoder()
                    .onMalformedInput(CodingErrorAction.REPORT)
                    .onUnmappableCharacter(CodingErrorAction.REPORT);
            return dec.decode(ByteBuffer.wrap(b)).toString();
        } catch (CharacterCodingException e) {
            Charset gb = availableCharset("GB18030", "GBK");
            return new String(b, gb);
        }
    }

    static Charset availableCharset(String... names) {
        for (String n : names) {
            if (Charset.isSupported(n)) return Charset.forName(n);
        }
        return StandardCharsets.UTF_8;
    }

    static final String PUNCT = "()[]{}<>《》\"'`\u3001\u3002,.;:?!_-\u2014\u00b7\u2026~@#$%^&*+=|\\/";

    static String norm(String s) {
        if (s == null) return "";
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c >= 0xFF01 && c <= 0xFF5E) c = (char) (c - 0xFEE0);
            if (Character.isWhitespace(c) || c == '\u3000') continue;
            if (PUNCT.indexOf(c) >= 0 || c == '\u201c' || c == '\u201d' || c == '\u2018' || c == '\u2019') continue;
            sb.append(Character.toLowerCase(c));
        }
        return sb.toString();
    }

    static Set<String> bigrams(String n) {
        Set<String> out = new HashSet<>();
        if (n.isEmpty()) return out;
        if (n.length() == 1) { out.add(n); return out; }
        for (int i = 0; i < n.length() - 1; i++) out.add(n.substring(i, i + 2));
        return out;
    }

    static double dice(Set<String> a, Set<String> b) {
        if (a.isEmpty() || b.isEmpty()) return 0;
        int hit = 0;
        for (String s : a) if (b.contains(s)) hit++;
        return (2.0 * hit) / (a.size() + b.size());
    }

    static String cleanStem(String s) {
        return s.replaceAll("答案是[：:][^\\n]*", "")
                .replaceAll("(?m)^\\s*[A-Za-z]\\s*[、.．:：)）]\\s*.*$", "")
                .replaceAll("(?m)^\\s*(正确答案|你的答案|参考答案)[：:]?\\s*$", "")
                .trim();
    }

    static String unescapeHtml(String s) {
        return s.replace("&nbsp;", " ").replace("&amp;", "&").replace("&lt;", "<")
                .replace("&gt;", ">").replace("&quot;", "\"").replace("&#39;", "'")
                .replace("&apos;", "'").replace("&#160;", " ");
    }

    static String stripTags(String s) {
        return cleanStem(unescapeHtml(TAG.matcher(s).replaceAll(" ").replaceAll("\\s+", " ")));
    }

    static String typeOf(String t) {
        if (t == null) return "";
        if (t.contains("判断") || t.toLowerCase().contains("judge")) return "判断";
        if (t.contains("多选") || t.toLowerCase().contains("multi")) return "多选";
        if (t.contains("单选") || t.toLowerCase().contains("single")) return "单选";
        return "";
    }

    // ---------------- 题库解析 ----------------

    static List<Question> parseBank(Path file) throws IOException {
        String text = readText(file);
        String[] lines = text.split("\\r?\\n");
        String subject = lines.length > 0 ? lines[0].trim() : file.getFileName().toString();
        String type = "";
        List<Question> list = new ArrayList<>();
        Question cur = null;
        int perType = 0;
        for (String raw : lines) {
            String line = raw.trim();
            if (line.isEmpty()) continue;
            Matcher sec = SECTION.matcher(line);
            if (sec.matches()) { type = sec.group(1); perType = 0; continue; }
            Matcher ans = ANSWER_MARK.matcher(line);
            int idx = line.lastIndexOf("答案是");
            if (idx >= 0 && ans.find(idx)) {
                cur = new Question();
                cur.subject = subject;
                cur.type = type;
                cur.stem = line.substring(0, idx).trim();
                cur.answer = ans.group(1).trim();
                cur.source = "题库";
                cur.finish(subject, ++perType);
                list.add(cur);
            } else if (cur != null) {
                Matcher opt = OPTION.matcher(line);
                if (opt.matches()) cur.options.put(opt.group(1).toUpperCase(Locale.ROOT), opt.group(2).trim());
            }
        }
        // 判断题统一为 A=正确 / B=错误
        for (Question q : list) {
            if ("判断题".equals(q.type)) {
                q.options.clear();
                q.options.put("A", "正确");
                q.options.put("B", "错误");
                q.answer = "正确".equals(q.answer) || "A".equalsIgnoreCase(q.answer) ? "A" : "B";
                q.finish(q.subject, 0);
            }
        }
        return list;
    }

    static List<Question> parseBankDir(Path dir) throws IOException {
        List<Path> files = new ArrayList<>();
        if (Files.isDirectory(dir)) {
            try (var stream = Files.list(dir)) {
                stream.filter(p -> p.getFileName().toString().endsWith(".txt"))
                        .filter(p -> p.getFileName().toString().startsWith("2026") || p.getFileName().toString().contains("题库"))
                        .sorted().forEach(files::add);
            }
            if (files.isEmpty()) {
                try (var stream = Files.list(dir)) {
                    stream.filter(p -> p.getFileName().toString().toLowerCase(Locale.ROOT).endsWith(".txt"))
                            .sorted().forEach(files::add);
                }
            }
        } else if (Files.isRegularFile(dir)) {
            files.add(dir);
        }
        if (files.isEmpty()) throw new IOException("未在目录找到题库 txt 文件：" + dir);
        List<Question> all = new ArrayList<>();
        for (Path p : files) all.addAll(parseBank(p));
        return all;
    }

    /** 解析智慧教育训练平台「答题回顾」HTML 中的 review-block 题块 */
    static List<PageQuestion> parseHtml(String html) {
        List<PageQuestion> out = new ArrayList<>();
        String[] parts = html.split("class=\"review-block", -1);
        for (int p = 1; p < parts.length; p++) {
            String block = parts[p];
            Matcher mq = HTML_QUESTION.matcher(block);
            if (!mq.find()) continue;
            PageQuestion pq = new PageQuestion();
            pq.stem = stripTags(mq.group(1));
            Matcher mt = HTML_TYPE.matcher(block);
            if (mt.find()) {
                String code = mt.group(1);
                String label = mt.group(2).trim();
                pq.type = label.isEmpty() ? ("single".equals(code) ? "单选题" : "multi".equals(code) ? "多选题" : "判断题") : label;
            }
            Matcher mr = HTML_ROW.matcher(block);
            while (mr.find()) {
                String row = mr.group(1);
                if (row.contains("正确答案")) {
                    Matcher tk = HTML_TOKEN.matcher(row);
                    List<String> letters = new ArrayList<>();
                    while (tk.find()) letters.add(stripTags(tk.group(1)));
                    pq.expectedAnswer = String.join(",", letters);
                }
            }
            Matcher mo = HTML_OPTION.matcher(block);
            while (mo.find()) {
                String key = stripTags(mo.group(1)).toUpperCase(Locale.ROOT);
                String val = stripTags(mo.group(2));
                if (!key.isEmpty() && !val.isEmpty()) pq.options.put(key, val);
            }
            out.add(pq);
        }
        return out;
    }

    // ---------------- 匹配与答案还原 ----------------

    static List<String> optionValues(LinkedHashMap<String, String> map) {
        return new ArrayList<>(map.values());
    }

    static List<Match> matchQuestion(List<Question> bank, String rawStem, LinkedHashMap<String, String> presented, String type, int limit) {
        String stem = cleanStem(rawStem);
        String nq = norm(stem);
        Set<String> bgq = bigrams(nq);
        List<String> pOpts = presented == null ? null : optionValues(presented);
        List<String> pN = new ArrayList<>();
        if (pOpts != null) for (String o : pOpts) pN.add(norm(o));
        String tNorm = typeOf(type);
        List<Match> scored = new ArrayList<>();
        for (Question q : bank) {
            double s = 0;
            if (q.normStem.equals(nq)) s += 1000;
            else {
                s += dice(bgq, q.bigrams) * 500;
                if (nq.length() > 4 && (q.normStem.contains(nq) || nq.contains(q.normStem))) s += 150;
                if (nq.length() >= 8) {
                    int grams = 0, hit = 0;
                    for (int g = 0; g <= nq.length() - 3; g++) {
                        grams++;
                        if (q.normStem.contains(nq.substring(g, g + 3))) hit++;
                    }
                    if (grams > 0) s += (double) hit / grams * 120;
                }
            }
            if (pN != null && !pN.isEmpty()) {
                int overlap = 0, corr = 0;
                for (String o : q.options.values()) {
                    String no = norm(o);
                    if (!no.isEmpty() && pN.contains(no)) overlap++;
                }
                s += (double) overlap / Math.max(Math.max(q.options.size(), pN.size()), 1) * 300;
                for (String ct : q.correctTexts) if (pN.contains(ct)) corr++;
                s += (corr == q.correctTexts.size() && !q.correctTexts.isEmpty()) ? 200 : -220;
            }
            if (!tNorm.isEmpty()) s += typeOf(q.type).equals(tNorm) ? 40 : -60;
            Match m = new Match();
            m.q = q;
            m.score = s;
            resolveAnswer(q, pOpts, m);
            scored.add(m);
        }
        scored.sort(Comparator.comparingDouble((Match m) -> m.score).reversed());
        List<Match> unique = new ArrayList<>();
        Set<String> keys = new HashSet<>();
        for (Match m : scored) {
            List<String> opts = new ArrayList<>();
            for (String v : m.q.options.values()) opts.add(norm(v));
            Collections.sort(opts);
            String key = m.q.normStem + "|" + String.join("|", opts);
            if (keys.add(key)) {
                unique.add(m);
                if (unique.size() >= limit) break;
            }
        }
        return unique;
    }

    static void resolveAnswer(Question q, List<String> presented, Match m) {
        m.mappedTexts = new ArrayList<>();
        if (presented == null || presented.isEmpty()) {
            m.mappedLetters = q.answer;
            for (String l : q.answer.split(",")) {
                String v = q.options.get(l.trim().toUpperCase(Locale.ROOT));
                if (v != null) m.mappedTexts.add(v);
            }
            m.mappedCount = q.correctTexts.size();
            return;
        }
        List<String> pN = new ArrayList<>();
        for (String o : presented) pN.add(norm(o));
        List<Integer> keys = new ArrayList<>();
        for (String ct : q.correctTexts) {
            int found = -1;
            for (int i = 0; i < pN.size(); i++) if (ct.equals(pN.get(i))) { found = i; break; }
            if (found < 0 && !ct.isEmpty()) {
                Set<String> bt = bigrams(ct);
                double best = 0.72;
                for (int i = 0; i < pN.size(); i++) {
                    double d = dice(bigrams(pN.get(i)), bt);
                    if (d > best) { best = d; found = i; }
                }
            }
            if (found >= 0 && !keys.contains(found)) keys.add(found);
        }
        Collections.sort(keys);
        StringBuilder sb = new StringBuilder();
        for (int k : keys) {
            if (sb.length() > 0) sb.append(',');
            sb.append((char) ('A' + k));
            m.mappedTexts.add(presented.get(k));
        }
        m.mappedLetters = sb.toString();
        m.mappedCount = keys.size();
    }

    // ---------------- JSON ----------------

    static String jsonString(String s) {
        StringBuilder sb = new StringBuilder("\"");
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '"': sb.append("\\\""); break;
                case '\\': sb.append("\\\\"); break;
                case '\n': sb.append("\\n"); break;
                case '\r': sb.append("\\r"); break;
                case '\t': sb.append("\\t"); break;
                case '<': sb.append("\\u003c"); break;
                case '>': sb.append("\\u003e"); break;
                case '&': sb.append("\\u0026"); break;
                default:
                    if (c < 0x20) sb.append(String.format("\\u%04x", (int) c));
                    else sb.append(c);
            }
        }
        return sb.append('"').toString();
    }

    static String bankToJsArray(List<Question> bank) {
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < bank.size(); i++) {
            Question q = bank.get(i);
            if (i > 0) sb.append(',');
            sb.append('[').append(jsonString(q.subject)).append(',').append(jsonString(q.type)).append(',')
                    .append(jsonString(q.stem)).append(',').append(jsonString(q.answer)).append(",[");
            boolean first = true;
            for (String v : q.options.values()) {
                if (!first) sb.append(',');
                first = false;
                sb.append(jsonString(v));
            }
            sb.append("],").append(jsonString(q.source)).append(']');
        }
        return sb.append(']').toString();
    }

    static String bankToJson(List<Question> bank) {
        StringBuilder sb = new StringBuilder("[\n");
        for (int i = 0; i < bank.size(); i++) {
            Question q = bank.get(i);
            if (i > 0) sb.append(",\n");
            sb.append("  {\"id\":").append(jsonString(q.id))
                    .append(",\"subject\":").append(jsonString(q.subject))
                    .append(",\"type\":").append(jsonString(q.type))
                    .append(",\"stem\":").append(jsonString(q.stem))
                    .append(",\"answer\":").append(jsonString(q.answer))
                    .append(",\"options\":{");
            boolean first = true;
            for (Map.Entry<String, String> e : q.options.entrySet()) {
                if (!first) sb.append(',');
                first = false;
                sb.append(jsonString(e.getKey())).append(':').append(jsonString(e.getValue()));
            }
            sb.append("},\"source\":").append(jsonString(q.source)).append('}');
        }
        return sb.append("\n]").toString();
    }

    static final class JsonParser {
        final String s;
        int i = 0;
        JsonParser(String s) { this.s = s; }
        void ws() { while (i < s.length() && Character.isWhitespace(s.charAt(i))) i++; }
        Object parse() {
            ws();
            char c = s.charAt(i);
            if (c == '{') return object();
            if (c == '[') return array();
            if (c == '"') return string();
            if (s.startsWith("true", i)) { i += 4; return Boolean.TRUE; }
            if (s.startsWith("false", i)) { i += 5; return Boolean.FALSE; }
            if (s.startsWith("null", i)) { i += 4; return null; }
            int st = i;
            while (i < s.length() && "-+.eE0123456789".indexOf(s.charAt(i)) >= 0) i++;
            return Double.parseDouble(s.substring(st, i));
        }
        Map<String, Object> object() {
            Map<String, Object> m = new LinkedHashMap<>();
            i++; ws();
            if (i < s.length() && s.charAt(i) == '}') { i++; return m; }
            while (i < s.length()) {
                ws();
                String k = string();
                ws(); i++; // :
                m.put(k, parse());
                ws();
                if (i < s.length() && s.charAt(i) == ',') { i++; continue; }
                if (i < s.length() && s.charAt(i) == '}') { i++; break; }
                break;
            }
            return m;
        }
        List<Object> array() {
            List<Object> l = new ArrayList<>();
            i++; ws();
            if (i < s.length() && s.charAt(i) == ']') { i++; return l; }
            while (i < s.length()) {
                l.add(parse());
                ws();
                if (i < s.length() && s.charAt(i) == ',') { i++; continue; }
                if (i < s.length() && s.charAt(i) == ']') { i++; break; }
                break;
            }
            return l;
        }
        String string() {
            StringBuilder sb = new StringBuilder();
            i++; // "
            while (i < s.length()) {
                char c = s.charAt(i++);
                if (c == '"') break;
                if (c == '\\') {
                    char e = s.charAt(i++);
                    switch (e) {
                        case 'n': sb.append('\n'); break;
                        case 'r': sb.append('\r'); break;
                        case 't': sb.append('\t'); break;
                        case 'u': sb.append((char) Integer.parseInt(s.substring(i, i + 4), 16)); i += 4; break;
                        default: sb.append(e);
                    }
                } else sb.append(c);
            }
            return sb.toString();
        }
    }

    static List<Question> loadIndexJson(Path p) throws IOException {
        Object root = new JsonParser(readText(p)).parse();
        List<Question> out = new ArrayList<>();
        for (Object o : (List<?>) root) {
            Map<?, ?> m = (Map<?, ?>) o;
            Question q = new Question();
            q.id = str(m.get("id"));
            q.subject = str(m.get("subject"));
            q.type = str(m.get("type"));
            q.stem = str(m.get("stem"));
            q.answer = str(m.get("answer"));
            q.source = str(m.get("source"));
            Object opts = m.get("options");
            if (opts instanceof Map<?, ?>) {
                for (Map.Entry<?, ?> e : ((Map<?, ?>) opts).entrySet()) {
                    q.options.put(str(e.getKey()), str(e.getValue()));
                }
            }
            q.finish(q.subject, out.size() + 1);
            out.add(q);
        }
        return out;
    }

    static String str(Object o) { return o == null ? "" : String.valueOf(o); }

    // ---------------- 路径与加载 ----------------

    static Path baseDir() {
        String prop = System.getProperty("quickquiz.dir");
        if (prop != null && !prop.isEmpty()) return Paths.get(prop).toAbsolutePath();
        try {
            Path loc = Paths.get(QuickQuiz.class.getProtectionDomain().getCodeSource().getLocation().toURI());
            return Files.isDirectory(loc) ? loc : loc.getParent();
        } catch (Exception e) {
            return Paths.get("").toAbsolutePath();
        }
    }

    static Path bankDir() {
        String prop = System.getProperty("quickquiz.bank");
        if (prop != null && !prop.isEmpty()) return Paths.get(prop);
        Path cwd = Paths.get("").toAbsolutePath();
        if (hasBankTxt(cwd)) return cwd;
        Path base = baseDir();
        if (hasBankTxt(base)) return base;
        return base;
    }

    static boolean hasBankTxt(Path dir) {
        if (!Files.isDirectory(dir)) return false;
        try (var stream = Files.list(dir)) {
            return stream.anyMatch(p -> p.getFileName().toString().startsWith("2026") && p.getFileName().toString().endsWith(".txt"));
        } catch (IOException e) { return false; }
    }

    static String loadEngine() throws IOException {
        String prop = System.getProperty("quickquiz.engine");
        if (prop != null) return readText(Paths.get(prop));
        try (InputStream in = QuickQuiz.class.getResourceAsStream("/quickquiz-engine.js")) {
            if (in != null) return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        }
        Path p = baseDir().resolve("quickquiz-engine.js");
        if (Files.exists(p)) return readText(p);
        throw new IOException("找不到 quickquiz-engine.js，请将它与 QuickQuiz.java 放在同一目录。");
    }

    static List<Question> loadBank() throws IOException {
        Path index = baseDir().resolve("index.json");
        Path bank = bankDir();
        if (hasBankTxt(bank)) {
            return parseBankDir(bank);
        }
        if (Files.exists(index)) return loadIndexJson(index);
        throw new IOException("未找到 2026*.txt 题库，也未找到 index.json。请用 --bank 指定题库目录，或先运行 build。");
    }

    // ---------------- 构建 ----------------

    static void build(String[] args) throws IOException {
        Path outDir = baseDir();
        Path bankPath = null;
        List<Path> htmlFiles = new ArrayList<>();
        for (int i = 1; i < args.length; i++) {
            if ("--bank".equals(args[i]) && i + 1 < args.length) bankPath = Paths.get(args[++i]);
            else if ("--html".equals(args[i]) && i + 1 < args.length) htmlFiles.add(Paths.get(args[++i]));
            else if ("--out".equals(args[i]) && i + 1 < args.length) outDir = Paths.get(args[++i]);
            else if (args[i].endsWith(".html")) htmlFiles.add(Paths.get(args[i]));
        }
        Files.createDirectories(outDir);
        List<Question> bank = parseBankDir(bankPath != null ? bankPath : bankDir());

        int htmlCount = 0;
        for (Path hf : htmlFiles) {
            List<PageQuestion> pages = parseHtml(readText(hf));
            String src = "答题回顾:" + hf.getFileName().toString();
            int n = 0;
            for (PageQuestion pq : pages) {
                LinkedHashMap<String, String> opts = pq.options;
                String ans = pq.expectedAnswer;
                if (opts.isEmpty() && "判断题".equals(pq.type)) {
                    opts.put("A", "正确"); opts.put("B", "错误");
                }
                if (ans.isEmpty()) continue;
                Question q = new Question();
                q.subject = src;
                q.type = pq.type;
                q.stem = pq.stem;
                q.answer = ans;
                q.options = opts;
                q.source = src;
                boolean valid = true;
                for (String l : ans.split(",")) if (!opts.containsKey(l.trim().toUpperCase(Locale.ROOT))) valid = false;
                if (!valid) continue;
                q.finish("HTML", ++n);
                bank.add(q);
                htmlCount++;
            }
        }

        int beforeDedupe = bank.size();
        bank = dedupe(bank);
        int dropped = beforeDedupe - bank.size();

        String engine = loadEngine();
        StringBuilder js = new StringBuilder();
        js.append("/* QuickQuiz 离线题库 v1.1 · 共 ").append(bank.size())
                .append(" 题（已去重，剔除 ").append(dropped)
                .append(" 条重复题干；回顾页读取 ").append(htmlCount).append(" 条）· 由 QuickQuiz.java 生成 */\n");
        js.append("window.QQ_BANK=").append(bankToJsArray(bank)).append(";\n");
        js.append(engine);
        Path jsOut = outDir.resolve("quickquiz.js");
        Files.writeString(jsOut, js.toString(), StandardCharsets.UTF_8);
        Path jsonOut = outDir.resolve("index.json");
        Files.writeString(jsonOut, bankToJson(bank), StandardCharsets.UTF_8);
        System.out.println("已生成 " + jsOut + "（" + (Files.size(jsOut) / 1024) + " KB）");
        System.out.println("已生成 " + jsonOut + "（共 " + bank.size() + " 题，去重 " + dropped + " 条）");
    }

    /** 去重签名：归一化题干 + 排序后的选项文本集合（选项顺序无关） */
    static String signature(Question q) {
        List<String> ov = new ArrayList<>();
        for (String v : q.options.values()) ov.add(norm(v));
        Collections.sort(ov);
        return q.normStem + "|" + String.join("|", ov);
    }

    static List<Question> dedupe(List<Question> in) {
        Set<String> seen = new HashSet<>();
        List<Question> out = new ArrayList<>();
        for (Question q : in) {
            if (seen.add(signature(q))) out.add(q);
        }
        return out;
    }

    // ---------------- 输出 ----------------

    static void printMatch(Match m, int rank) {
        Question q = m.q;
        System.out.printf("[%d] %s  %s  %s  (匹配 %.0f%%)%n", rank, q.subject, q.type, q.id, Math.min(100, m.score / 12.2));
        System.out.println("    题干：" + q.stem);
        System.out.println("    答案：" + m.mappedLetters + (m.mappedTexts.isEmpty() ? "" : "  " + String.join(" / ", m.mappedTexts)));
        for (Map.Entry<String, String> e : q.options.entrySet()) {
            System.out.println("      " + e.getKey() + ". " + e.getValue());
        }
    }

    static void search(List<Question> bank, String[] kws, int limit) {
        List<String> normKws = new ArrayList<>();
        for (String k : kws) normKws.add(norm(k));
        int count = 0;
        Set<String> seen = new HashSet<>();
        for (Question q : bank) {
            List<String> ov = new ArrayList<>();
            for (String v : q.options.values()) ov.add(norm(v));
            Collections.sort(ov);
            if (!seen.add(q.normStem + "|" + String.join("|", ov))) continue;
            String hay = norm(q.stem + " " + String.join(" ", q.options.values()) + " " + q.subject);
            boolean ok = true;
            for (String k : normKws) if (!hay.contains(k)) { ok = false; break; }
            if (!ok) continue;
            Match m = new Match();
            m.q = q; m.score = 1220;
            resolveAnswer(q, null, m);
            printMatch(m, ++count);
            if (count >= limit) break;
        }
        if (count == 0) System.out.println("未找到匹配题目。");
        else System.out.println("共显示 " + count + " 条。");
    }

    static void ask(List<Question> bank, String stem, LinkedHashMap<String, String> opts, String type, int limit) {
        List<Match> ms = matchQuestion(bank, stem, opts, type, limit);
        if (ms.isEmpty() || ms.get(0).score < 180) {
            System.out.println("未命中题库。");
            return;
        }
        for (int i = 0; i < ms.size(); i++) printMatch(ms.get(i), i + 1);
    }

    static void htmlCheck(List<Question> bank, Path file, Path jsonOut, Path annotatedOut) throws IOException {
        String html = readText(file);
        List<PageQuestion> pages = parseHtml(html);
        int ok = 0, diff = 0, miss = 0;
        StringBuilder report = new StringBuilder("[\n");
        for (int i = 0; i < pages.size(); i++) {
            PageQuestion pq = pages.get(i);
            List<Match> ms = matchQuestion(bank, pq.stem, pq.options, pq.type, 1);
            Match top = ms.isEmpty() ? null : ms.get(0);
            String mapped = top == null ? "" : top.mappedLetters;
            boolean same = top != null && top.score >= 180 && sameSet(mapped, pq.expectedAnswer);
            if (top == null || top.score < 180) miss++;
            else if (same) ok++;
            else diff++;
            System.out.printf("%3d. %s  题库映射=%s  页面答案=%s  %s%n",
                    i + 1, pq.stem.length() > 46 ? pq.stem.substring(0, 46) + "…" : pq.stem,
                    mapped, pq.expectedAnswer, same ? "一致" : (top == null ? "未命中" : "不一致"));
            if (i > 0) report.append(",\n");
            report.append("  {\"no\":").append(i + 1)
                    .append(",\"stem\":").append(jsonString(pq.stem))
                    .append(",\"type\":").append(jsonString(pq.type))
                    .append(",\"mapped\":").append(jsonString(mapped))
                    .append(",\"expected\":").append(jsonString(pq.expectedAnswer))
                    .append(",\"ok\":").append(same).append('}');
        }
        report.append("\n]\n");
        System.out.printf("共 %d 题：一致 %d，不一致 %d，未命中 %d%n", pages.size(), ok, diff, miss);
        if (jsonOut != null) Files.writeString(jsonOut, report.toString(), StandardCharsets.UTF_8);
        if (annotatedOut != null) {
            String badge = "<div style=\"display:inline-block;background:#e6f7ee;color:#0b7a45;border:1px solid #a9e5c6;border-radius:4px;padding:1px 6px;margin-left:8px;font-weight:700\">搜题答案：%s</div>";
            StringBuilder sb = new StringBuilder(html);
            int idx = 0;
            for (PageQuestion pq : pages) {
                List<Match> ms = matchQuestion(bank, pq.stem, pq.options, pq.type, 1);
                String ans = ms.isEmpty() ? "未命中" : ms.get(0).mappedLetters;
                String needle = "class=\"review-question\"";
                int pos = sb.indexOf(needle, idx);
                if (pos < 0) break;
                int close = sb.indexOf("</div>", pos);
                if (close < 0) break;
                sb.insert(close, String.format(badge, ans));
                idx = close + 60;
            }
            Files.writeString(annotatedOut, sb.toString(), StandardCharsets.UTF_8);
        }
    }

    static boolean sameSet(String a, String b) {
        Set<String> sa = new HashSet<>(Arrays.asList(a.split(",")));
        Set<String> sb = new HashSet<>(Arrays.asList(b.split(",")));
        return sa.equals(sb);
    }

    // ---------------- 交互模式 ----------------

    static void interactive(List<Question> bank) throws IOException {
        System.out.println("QuickQuiz 已加载 " + bank.size() + " 题。输入关键词或粘贴题干+选项，空行提交；/help 查看命令。");
        BufferedReader br = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
        while (true) {
            System.out.print("搜题> ");
            System.out.flush();
            String line = br.readLine();
            if (line == null) break;
            String trimmed = line.trim();
            if (trimmed.startsWith("/")) {
                if ("/exit".equals(trimmed) || "/quit".equals(trimmed)) break;
                if ("/help".equals(trimmed)) {
                    System.out.println("  直接输入关键词或题干；可连续粘贴 A、 B、 选项行，空行后匹配。");
                    System.out.println("  /count 题库数量   /search 关键词   /exit 退出");
                } else if ("/count".equals(trimmed)) {
                    System.out.println("题库共 " + bank.size() + " 题。");
                } else if (trimmed.startsWith("/search ")) {
                    search(bank, trimmed.substring(8).trim().split("\\s+"), 8);
                }
                continue;
            }
            if (trimmed.isEmpty()) continue;
            StringBuilder acc = new StringBuilder(trimmed);
            LinkedHashMap<String, String> opts = new LinkedHashMap<>();
            Matcher firstOpt = OPTION.matcher(trimmed);
            if (firstOpt.matches()) {
                opts.put(firstOpt.group(1).toUpperCase(Locale.ROOT), firstOpt.group(2).trim());
            }
            while (true) {
                String next = br.readLine();
                if (next == null) break;
                String nt = next.trim();
                if (nt.isEmpty()) break;
                acc.append('\n').append(nt);
                Matcher om = OPTION.matcher(nt);
                if (om.matches()) opts.put(om.group(1).toUpperCase(Locale.ROOT), om.group(2).trim());
            }
            ask(bank, acc.toString(), opts.isEmpty() ? null : opts, "", 3);
        }
    }

    // ---------------- 本地 HTTP 服务（纯 ServerSocket，无额外 JDK 模块依赖） ----------------

    static final class Reply {
        final int code;
        final String type;
        final byte[] body;
        final boolean cors;
        Reply(int code, String type, byte[] body, boolean cors) {
            this.code = code; this.type = type; this.body = body; this.cors = cors;
        }
    }

    static void serve(List<Question> bank, int port) throws IOException {
        ServerSocket server = new ServerSocket(port, 50, InetAddress.getByName("127.0.0.1"));
        System.out.println("QuickQuiz 服务已启动：http://127.0.0.1:" + port);
        System.out.println("  浏览器搜题页：http://127.0.0.1:" + port + "/");
        System.out.println("  页内注入脚本：http://127.0.0.1:" + port + "/quickquiz.js");
        System.out.println("  书签代码：javascript:(function(){var s=document.createElement('script');s.src='http://127.0.0.1:"
                + port + "/quickquiz.js';document.head.appendChild(s)})()");
        System.out.println("按 Ctrl+C 停止。");
        while (true) {
            Socket sock = server.accept();
            new Thread(() -> {
                try (Socket s = sock) {
                    s.setSoTimeout(10000);
                    InputStream raw = s.getInputStream();
                    ByteArrayOutputStream headBuf = new ByteArrayOutputStream();
                    StringBuilder tail = new StringBuilder();
                    while (true) {
                        int b = raw.read();
                        if (b < 0) return;
                        headBuf.write(b);
                        tail.append((char) b);
                        if (tail.length() > 4) tail.delete(0, tail.length() - 4);
                        String t = tail.toString();
                        if (t.endsWith("\r\n\r\n") || t.endsWith("\n\n")) break;
                    }
                    String[] lines = headBuf.toString(StandardCharsets.ISO_8859_1).split("\\r?\\n");
                    if (lines.length == 0) return;
                    String[] parts = lines[0].split(" ");
                    String method = parts.length > 0 ? parts[0] : "GET";
                    String target = parts.length > 1 ? parts[1] : "/";
                    int len = 0;
                    for (int li = 1; li < lines.length; li++) {
                        String hdr = lines[li];
                        if (hdr.toLowerCase(Locale.ROOT).startsWith("content-length:")) {
                            try { len = Integer.parseInt(hdr.substring(15).trim()); } catch (Exception ignored) { }
                        }
                    }
                    byte[] buf = new byte[Math.max(0, len)];
                    int read = 0;
                    while (read < buf.length) {
                        int n = raw.read(buf, read, buf.length - read);
                        if (n < 0) break;
                        read += n;
                    }
                    String postBody = new String(buf, 0, read, StandardCharsets.UTF_8);
                    int qpos = target.indexOf('?');
                    String path = qpos >= 0 ? target.substring(0, qpos) : target;
                    String rawQuery = qpos >= 0 ? target.substring(qpos + 1) : "";
                    Reply r = route(method, path, rawQuery, postBody, bank);
                    OutputStream os = s.getOutputStream();
                    String reason = r.code == 200 ? "OK" : "Error";
                    String head = "HTTP/1.1 " + r.code + " " + reason + "\r\n"
                            + "Content-Type: " + r.type + "\r\n"
                            + "Content-Length: " + r.body.length + "\r\n";
                    if (r.cors) head += "Access-Control-Allow-Origin: *\r\n";
                    head += "Connection: close\r\n\r\n";
                    os.write(head.getBytes(StandardCharsets.ISO_8859_1));
                    os.write(r.body);
                    os.flush();
                } catch (Exception ignored) { }
            }).start();
        }
    }

    static Reply route(String method, String path, String rawQuery, String postBody, List<Question> bank) {
        try {
            Map<String, String> params = queryParams(rawQuery);
            if ("/quickquiz.js".equals(path)) {
                Path jsPath = baseDir().resolve("quickquiz.js");
                if (!Files.exists(jsPath)) build(new String[]{"build"});
                return new Reply(200, "application/javascript; charset=utf-8", Files.readAllBytes(jsPath), true);
            }
            if ("/index.json".equals(path)) {
                return new Reply(200, "application/json; charset=utf-8", bankToJson(bank).getBytes(StandardCharsets.UTF_8), true);
            }
            if ("/search".equals(path)) {
                String kw = params.getOrDefault("q", "");
                int limit = Integer.parseInt(params.getOrDefault("limit", "10"));
                List<Match> ms;
                if (kw.trim().isEmpty()) {
                    ms = Collections.emptyList();
                } else if (kw.contains(" ") || kw.contains("　")) {
                    String[] kws = kw.trim().split("\\s+");
                    List<String> nks = new ArrayList<>();
                    for (String k : kws) nks.add(norm(k));
                    List<Match> found = new ArrayList<>();
                    Set<String> seen = new HashSet<>();
                    for (Question item : bank) {
                        List<String> ov = new ArrayList<>();
                        for (String v : item.options.values()) ov.add(norm(v));
                        Collections.sort(ov);
                        if (!seen.add(item.normStem + "|" + String.join("|", ov))) continue;
                        String hay = norm(item.stem + " " + String.join(" ", item.options.values()) + " " + item.subject);
                        boolean ok = true;
                        for (String nk : nks) if (!hay.contains(nk)) { ok = false; break; }
                        if (ok) {
                            Match m = new Match(); m.q = item; m.score = 1220;
                            resolveAnswer(item, null, m);
                            found.add(m);
                            if (found.size() >= limit) break;
                        }
                    }
                    ms = found;
                } else {
                    ms = matchQuestion(bank, kw, null, params.get("type"), limit);
                }
                StringBuilder sb = new StringBuilder("[");
                for (int i = 0; i < ms.size(); i++) {
                    Match m = ms.get(i);
                    if (i > 0) sb.append(',');
                    sb.append("{\"subject\":").append(jsonString(m.q.subject))
                            .append(",\"type\":").append(jsonString(m.q.type))
                            .append(",\"stem\":").append(jsonString(m.q.stem))
                            .append(",\"answer\":").append(jsonString(m.mappedLetters))
                            .append(",\"texts\":[");
                    for (int j = 0; j < m.mappedTexts.size(); j++) {
                        if (j > 0) sb.append(',');
                        sb.append(jsonString(m.mappedTexts.get(j)));
                    }
                    sb.append("],\"score\":").append(Math.round(m.score)).append('}');
                }
                return new Reply(200, "application/json; charset=utf-8", sb.append(']').toString().getBytes(StandardCharsets.UTF_8), true);
            }
            if ("/match".equals(path) && "POST".equals(method)) {
                Map<?, ?> req = (Map<?, ?>) new JsonParser(postBody).parse();
                String stem = str(req.get("question"));
                String type = str(req.get("type"));
                LinkedHashMap<String, String> opts = new LinkedHashMap<>();
                Object o = req.get("options");
                if (o instanceof Map<?, ?>) {
                    for (Map.Entry<?, ?> e : ((Map<?, ?>) o).entrySet()) opts.put(str(e.getKey()), str(e.getValue()));
                }
                List<Match> ms = matchQuestion(bank, stem, opts.isEmpty() ? null : opts, type, 3);
                StringBuilder sb = new StringBuilder("[");
                for (int i = 0; i < ms.size(); i++) {
                    Match m = ms.get(i);
                    if (i > 0) sb.append(',');
                    sb.append("{\"subject\":").append(jsonString(m.q.subject))
                            .append(",\"type\":").append(jsonString(m.q.type))
                            .append(",\"stem\":").append(jsonString(m.q.stem))
                            .append(",\"bankAnswer\":").append(jsonString(m.q.answer))
                            .append(",\"answer\":").append(jsonString(m.mappedLetters))
                            .append(",\"texts\":[");
                    for (int j = 0; j < m.mappedTexts.size(); j++) {
                        if (j > 0) sb.append(',');
                        sb.append(jsonString(m.mappedTexts.get(j)));
                    }
                    sb.append("],\"score\":").append(Math.round(m.score)).append('}');
                }
                return new Reply(200, "application/json; charset=utf-8", sb.append(']').toString().getBytes(StandardCharsets.UTF_8), true);
            }
            String page = "<!doctype html><html lang=zh-CN><head><meta charset=utf-8><title>QuickQuiz 搜题</title>"
                    + "<style>body{font:14px/1.6 'Microsoft YaHei',sans-serif;max-width:860px;margin:30px auto;padding:0 16px;color:#1e3a5f}"
                    + "h1{font-size:20px}input{width:100%;box-sizing:border-box;padding:10px 12px;font-size:15px;border:1px solid #cbd8e6;border-radius:8px}"
                    + ".card{border:1px solid #dce6f2;border-radius:8px;padding:12px;margin-top:10px;background:#f8fbff}"
                    + ".ans{color:#0b7a45;font-weight:800;font-size:17px}.meta{color:#6b829b;font-size:12px}"
                    + "</style></head><body><h1>QuickQuiz 离线搜题 · " + bank.size() + " 题</h1>"
                    + "<input id=q placeholder='输入关键词或整段题干，回车搜索' autofocus>"
                    + "<div id=out></div><script>"
                    + "const q=document.getElementById('q'),out=document.getElementById('out');"
                    + "async function go(){const r=await fetch('/search?q='+encodeURIComponent(q.value));const d=await r.json();"
                    + "out.innerHTML=d.map(x=>'<div class=card><div class=ans>'+x.answer+' '+(x.texts.join(' / '))+'</div>"
                    + "<div class=meta>'+x.subject+' · '+x.type+'</div><div>'+x.stem+'</div></div>').join('')||'<p>无结果</p>';}"
                    + "q.addEventListener('input',()=>{clearTimeout(window.t);window.t=setTimeout(go,150)});"
                    + "</script></body></html>";
            return new Reply(200, "text/html; charset=utf-8", page.getBytes(StandardCharsets.UTF_8), false);
        } catch (Exception e) {
            return new Reply(500, "text/plain; charset=utf-8", ("ERROR: " + e).getBytes(StandardCharsets.UTF_8), true);
        }
    }

    static Map<String, String> queryParams(String raw) {
        Map<String, String> m = new HashMap<>();
        if (raw == null) return m;
        for (String part : raw.split("&")) {
            int i = part.indexOf('=');
            if (i < 0) continue;
            try {
                m.put(java.net.URLDecoder.decode(part.substring(0, i), StandardCharsets.UTF_8),
                        java.net.URLDecoder.decode(part.substring(i + 1), StandardCharsets.UTF_8));
            } catch (Exception ignored) { }
        }
        return m;
    }

    // ---------------- 主入口 ----------------

    public static void main(String[] args) throws Exception {
        String cmd = args.length > 0 ? args[0] : "interactive";
        if ("build".equals(cmd)) { build(args); return; }
        List<Question> bank = loadBank();
        switch (cmd) {
            case "search": {
                int limit = 10;
                List<String> kws = new ArrayList<>();
                for (int i = 1; i < args.length; i++) {
                    if ("--limit".equals(args[i]) && i + 1 < args.length) limit = Integer.parseInt(args[++i]);
                    else kws.add(args[i]);
                }
                if (kws.isEmpty()) { System.out.println("用法：search 关键词1 [关键词2 ...]"); return; }
                search(bank, kws.toArray(new String[0]), limit);
                break;
            }
            case "ask": {
                StringBuilder stem = new StringBuilder();
                LinkedHashMap<String, String> opts = new LinkedHashMap<>();
                String type = "";
                int limit = 3;
                for (int i = 1; i < args.length; i++) {
                    if ("--options".equals(args[i]) && i + 1 < args.length) {
                        String[] pairs = args[++i].split(";");
                        for (String pair : pairs) {
                            int eq = pair.indexOf('=');
                            if (eq > 0) opts.put(pair.substring(0, eq).trim().toUpperCase(Locale.ROOT), pair.substring(eq + 1).trim());
                        }
                    } else if ("--type".equals(args[i]) && i + 1 < args.length) type = args[++i];
                    else if ("--limit".equals(args[i]) && i + 1 < args.length) limit = Integer.parseInt(args[++i]);
                    else if (stem.length() > 0) stem.append(' ').append(args[i]);
                    else stem.append(args[i]);
                }
                ask(bank, stem.toString(), opts.isEmpty() ? null : opts, type, limit);
                break;
            }
            case "html": {
                if (args.length < 2) { System.out.println("用法：html <回顾页.html> [--json out.json] [--annotated out.html]"); return; }
                Path jsonOut = null, annOut = null;
                for (int i = 2; i < args.length; i++) {
                    if ("--json".equals(args[i]) && i + 1 < args.length) jsonOut = Paths.get(args[++i]);
                    else if ("--annotated".equals(args[i]) && i + 1 < args.length) annOut = Paths.get(args[++i]);
                }
                htmlCheck(bank, Paths.get(args[1]), jsonOut, annOut);
                break;
            }
            case "serve": {
                int port = args.length > 1 ? Integer.parseInt(args[1]) : 8765;
                serve(bank, port);
                break;
            }
            case "count":
                System.out.println("题库共 " + bank.size() + " 题。");
                break;
            case "interactive":
                interactive(bank);
                break;
            default:
                System.out.println("未知命令：" + cmd);
                System.out.println("可用命令：build | search | ask | html | serve | count | interactive");
        }
    }
}
