package io.doomwatch.db;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;

import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Query Sanitization and PII Masking Engine for SQL, MongoDB BSON/JSON, and Redis commands.
 */
public final class QuerySanitizer {

    private static final ObjectMapper MAPPER = new ObjectMapper();

    private static final Pattern BLOCK_COMMENT = Pattern.compile("/\\*[\\s\\S]*?\\*/");
    private static final Pattern LINE_COMMENT = Pattern.compile("--[^\\r\\n]*");
    private static final Pattern FIRST_WORD = Pattern.compile("^([a-zA-Z]+)");
    private static final Pattern SELECT_FROM = Pattern.compile("(?i)\\bFROM\\s+[\"`]?([a-zA-Z0-9_$.]+)[\"`]?");
    private static final Pattern INSERT_INTO = Pattern.compile("(?i)\\bINSERT\\s+INTO\\s+[\"`]?([a-zA-Z0-9_$.]+)[\"`]?");
    private static final Pattern UPDATE_TBL = Pattern.compile("(?i)\\bUPDATE\\s+[\"`]?([a-zA-Z0-9_$.]+)[\"`]?");
    private static final Pattern DELETE_FROM = Pattern.compile("(?i)\\bDELETE\\s+FROM\\s+[\"`]?([a-zA-Z0-9_$.]+)[\"`]?");
    private static final Pattern DDL_TBL = Pattern.compile("(?i)\\bTABLE\\s+[\"`]?([a-zA-Z0-9_$.]+)[\"`]?");

    private static final Pattern UUID_PATTERN = Pattern.compile(
            "\\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\\b");
    private static final Pattern SINGLE_QUOTE_STR = Pattern.compile("'(?:[^'\\\\]|\\\\.)*'");
    private static final Pattern DOUBLE_QUOTE_STR = Pattern.compile("\"(?:[^\"\\\\]|\\\\.)*\"");
    private static final Pattern HEX_PATTERN = Pattern.compile("\\b0x[0-9a-fA-F]+\\b");
    private static final Pattern NUM_PATTERN = Pattern.compile("(?<=[=<>!,\\s(])\\b\\d+(?:\\.\\d+)?\\b(?=[,\\s);]|$)");
    private static final Pattern WHITESPACE = Pattern.compile("\\s+");

    private QuerySanitizer() {}

    public static final class SqlSanitizeResult {
        private final String statement;
        private final String operation;
        private final String table;

        public SqlSanitizeResult(String statement, String operation, String table) {
            this.statement = statement;
            this.operation = operation;
            this.table = table;
        }

        public String getStatement() { return statement; }
        public String getOperation() { return operation; }
        public String getTable() { return table; }
    }

    public static final class RedisSanitizeResult {
        private final String statement;
        private final String operation;
        private final String key;

        public RedisSanitizeResult(String statement, String operation, String key) {
            this.statement = statement;
            this.operation = operation;
            this.key = key;
        }

        public String getStatement() { return statement; }
        public String getOperation() { return operation; }
        public String getKey() { return key; }
    }

    public static final class MemcachedSanitizeResult {
        private final String statement;
        private final String operation;
        private final String key;

        public MemcachedSanitizeResult(String statement, String operation, String key) {
            this.statement = statement;
            this.operation = operation;
            this.key = key;
        }

        public String getStatement() { return statement; }
        public String getOperation() { return operation; }
        public String getKey() { return key; }
    }

    public static SqlSanitizeResult sanitizeSqlQuery(String sql, int maxBytes) {
        if (sql == null || sql.isEmpty()) {
            return new SqlSanitizeResult("", "UNKNOWN", null);
        }
        int cap = maxBytes > 0 ? maxBytes : 2048;
        String text = sql.length() > cap * 2 ? sql.substring(0, cap * 2) : sql;

        // 1. Strip SQL comments
        text = BLOCK_COMMENT.matcher(text).replaceAll(" ");
        text = LINE_COMMENT.matcher(text).replaceAll(" ");

        // 2. Extract operation & table before parameterization
        String trimmed = text.trim();
        Matcher opMatcher = FIRST_WORD.matcher(trimmed);
        String operation = opMatcher.find() ? opMatcher.group(1).toUpperCase(Locale.ROOT) : "SQL";

        String table = null;
        String upperTrimmed = trimmed.toUpperCase(Locale.ROOT);
        if (upperTrimmed.startsWith("SELECT")) {
            table = findFirstGroup(SELECT_FROM, trimmed);
        } else if (upperTrimmed.startsWith("INSERT")) {
            table = findFirstGroup(INSERT_INTO, trimmed);
        } else if (upperTrimmed.startsWith("UPDATE")) {
            table = findFirstGroup(UPDATE_TBL, trimmed);
        } else if (upperTrimmed.startsWith("DELETE")) {
            table = findFirstGroup(DELETE_FROM, trimmed);
        } else if (upperTrimmed.startsWith("CREATE") || upperTrimmed.startsWith("DROP")
                || upperTrimmed.startsWith("ALTER") || upperTrimmed.startsWith("TRUNCATE")) {
            table = findFirstGroup(DDL_TBL, trimmed);
        }

        // 3. Parameterize UUIDs, string literals, hex constants, numeric literals
        text = UUID_PATTERN.matcher(text).replaceAll("?");
        text = SINGLE_QUOTE_STR.matcher(text).replaceAll("?");
        text = DOUBLE_QUOTE_STR.matcher(text).replaceAll("?");
        text = HEX_PATTERN.matcher(text).replaceAll("?");
        text = NUM_PATTERN.matcher(text).replaceAll("?");

        // 4. Normalize whitespace & truncate
        text = WHITESPACE.matcher(text).replaceAll(" ").trim();
        text = truncateUtf8(text, cap);

        return new SqlSanitizeResult(text, operation, table);
    }

    public static String sanitizeMongoFilter(String json, int maxBytes) {
        if (json == null || json.isBlank()) {
            return "{}";
        }
        int cap = maxBytes > 0 ? maxBytes : 2048;
        try {
            JsonNode root = MAPPER.readTree(json);
            JsonNode masked = maskJsonNode(root);
            String serialized = MAPPER.writeValueAsString(masked);
            return truncateUtf8(serialized, cap);
        } catch (Exception e) {
            return truncateUtf8(json, cap);
        }
    }

    private static JsonNode maskJsonNode(JsonNode node) {
        if (node == null || node.isNull()) {
            return node;
        }
        if (node.isValueNode()) {
            return MAPPER.getNodeFactory().textNode("?");
        }
        if (node.isArray()) {
            ArrayNode arr = MAPPER.createArrayNode();
            for (JsonNode item : node) {
                arr.add(maskJsonNode(item));
            }
            return arr;
        }
        if (node.isObject()) {
            ObjectNode obj = MAPPER.createObjectNode();
            Iterator<Map.Entry<String, JsonNode>> fields = node.fields();
            while (fields.hasNext()) {
                Map.Entry<String, JsonNode> entry = fields.next();
                String key = entry.getKey();
                JsonNode val = entry.getValue();
                if (val == null || val.isNull()) {
                    obj.set(key, val);
                } else if (key.startsWith("$") || val.isObject() || val.isArray()) {
                    obj.set(key, maskJsonNode(val));
                } else {
                    obj.put(key, "?");
                }
            }
            return obj;
        }
        return MAPPER.getNodeFactory().textNode("?");
    }

    public static RedisSanitizeResult sanitizeRedisCommand(String command, List<String> args, int maxBytes) {
        int cap = maxBytes > 0 ? maxBytes : 2048;
        String operation = (command != null && !command.isEmpty())
                ? command.toUpperCase(Locale.ROOT)
                : "COMMAND";
        List<String> strArgs = args != null ? args : Collections.emptyList();
        String key = strArgs.isEmpty() ? null : strArgs.get(0);
        List<String> safeArgs = new ArrayList<>();

        switch (operation) {
            case "AUTH":
                safeArgs.add("[REDACTED]");
                break;

            case "SET":
            case "SETNX":
            case "SETEX":
            case "PSETEX":
                if (!strArgs.isEmpty()) safeArgs.add(strArgs.get(0));
                if (strArgs.size() > 1) safeArgs.add("[REDACTED]");
                for (int i = 2; i < strArgs.size(); i++) {
                    String arg = strArgs.get(i);
                    String upper = arg.toUpperCase(Locale.ROOT);
                    if ("EX".equals(upper) || "PX".equals(upper) || "NX".equals(upper)
                            || "XX".equals(upper) || "KEEPTTL".equals(upper)) {
                        safeArgs.add(arg);
                        if (i + 1 < strArgs.size()) {
                            safeArgs.add(strArgs.get(++i));
                        }
                    }
                }
                break;

            case "HSET":
            case "HMSET":
                if (!strArgs.isEmpty()) safeArgs.add(strArgs.get(0));
                for (int i = 1; i < strArgs.size(); i += 2) {
                    safeArgs.add(strArgs.get(i));
                    if (i + 1 < strArgs.size()) {
                        safeArgs.add("[REDACTED]");
                    }
                }
                break;

            case "LPUSH":
            case "RPUSH":
            case "SADD":
            case "ZADD":
                if (!strArgs.isEmpty()) safeArgs.add(strArgs.get(0));
                for (int i = 1; i < strArgs.size(); i++) {
                    safeArgs.add("[REDACTED]");
                }
                break;

            default:
                safeArgs.addAll(strArgs);
                break;
        }

        String statement = (operation + " " + String.join(" ", safeArgs)).trim();
        statement = truncateUtf8(statement, cap);
        return new RedisSanitizeResult(statement, operation, key);
    }

    public static MemcachedSanitizeResult sanitizeMemcachedCommand(String command, List<String> keys, int maxBytes) {
        int cap = maxBytes > 0 ? maxBytes : 2048;
        String operation = (command != null && !command.isEmpty())
                ? command.toUpperCase(Locale.ROOT)
                : "COMMAND";
        List<String> safeKeys = keys != null ? keys : Collections.emptyList();
        String primaryKey = safeKeys.isEmpty() ? null : safeKeys.get(0);

        boolean isWrite = "SET".equals(operation) || "ADD".equals(operation) || "REPLACE".equals(operation)
                || "APPEND".equals(operation) || "PREPEND".equals(operation) || "CAS".equals(operation);
        String statement;
        if (isWrite) {
            statement = primaryKey != null ? operation + " " + primaryKey + " [REDACTED]" : operation + " [REDACTED]";
        } else {
            statement = safeKeys.isEmpty() ? operation : operation + " " + String.join(" ", safeKeys);
        }
        statement = truncateUtf8(statement, cap);
        return new MemcachedSanitizeResult(statement, operation, primaryKey);
    }

    private static String findFirstGroup(Pattern pattern, String input) {
        Matcher m = pattern.matcher(input);
        return m.find() ? m.group(1) : null;
    }

    private static String truncateUtf8(String text, int maxBytes) {
        byte[] bytes = text.getBytes(StandardCharsets.UTF_8);
        if (bytes.length <= maxBytes) {
            return text;
        }
        String truncated = new String(bytes, 0, maxBytes, StandardCharsets.UTF_8);
        return truncated + "... [TRUNCATED]";
    }
}
