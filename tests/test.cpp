#include "ata.h"

#include <cassert>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <memory>
#include <string>
#include <string_view>
#include <vector>

static int tests_run = 0;
static int tests_passed = 0;

#define TEST(name) \
  static void test_##name(); \
  static struct test_reg_##name { \
    test_reg_##name() { \
      ++tests_run; \
      printf("  %-50s ", #name); \
      test_##name(); \
      ++tests_passed; \
      printf("PASS\n"); \
    } \
  } test_reg_instance_##name; \
  static void test_##name()

#define ASSERT(cond) \
  do { \
    if (!(cond)) { \
      printf("FAIL\n    assertion failed: %s\n    at %s:%d\n", #cond, \
             __FILE__, __LINE__); \
      std::exit(1); \
    } \
  } while (0)

// --- Type validation ---

TEST(type_string_valid) {
  auto r = ata::validate(R"({"type": "string"})", R"("hello")");
  ASSERT(r.valid);
}

TEST(type_string_invalid) {
  auto r = ata::validate(R"({"type": "string"})", "42");
  ASSERT(!r.valid);
  ASSERT(r.errors[0].code == ata::error_code::type_mismatch);
}

TEST(type_number_valid) {
  auto r = ata::validate(R"({"type": "number"})", "3.14");
  ASSERT(r.valid);
}

TEST(type_number_accepts_integer) {
  auto r = ata::validate(R"({"type": "number"})", "42");
  ASSERT(r.valid);
}

TEST(type_integer_valid) {
  auto r = ata::validate(R"({"type": "integer"})", "42");
  ASSERT(r.valid);
}

TEST(type_integer_rejects_float) {
  auto r = ata::validate(R"({"type": "integer"})", "3.14");
  ASSERT(!r.valid);
}

TEST(type_boolean_valid) {
  auto r = ata::validate(R"({"type": "boolean"})", "true");
  ASSERT(r.valid);
}

TEST(type_null_valid) {
  auto r = ata::validate(R"({"type": "null"})", "null");
  ASSERT(r.valid);
}

TEST(type_array_valid) {
  auto r = ata::validate(R"({"type": "array"})", "[1, 2, 3]");
  ASSERT(r.valid);
}

TEST(type_object_valid) {
  auto r = ata::validate(R"({"type": "object"})", R"({"a": 1})");
  ASSERT(r.valid);
}

TEST(type_union) {
  auto r = ata::validate(R"({"type": ["string", "number"]})", R"("hi")");
  ASSERT(r.valid);
  auto r2 = ata::validate(R"({"type": ["string", "number"]})", "42");
  ASSERT(r2.valid);
  auto r3 = ata::validate(R"({"type": ["string", "number"]})", "true");
  ASSERT(!r3.valid);
}

// --- Numeric constraints ---

TEST(minimum) {
  auto r = ata::validate(R"({"type":"number","minimum":5})", "5");
  ASSERT(r.valid);
  auto r2 = ata::validate(R"({"type":"number","minimum":5})", "4");
  ASSERT(!r2.valid);
}

TEST(maximum) {
  auto r = ata::validate(R"({"type":"number","maximum":10})", "10");
  ASSERT(r.valid);
  auto r2 = ata::validate(R"({"type":"number","maximum":10})", "11");
  ASSERT(!r2.valid);
}

TEST(exclusive_minimum) {
  auto r = ata::validate(R"({"type":"number","exclusiveMinimum":5})", "6");
  ASSERT(r.valid);
  auto r2 = ata::validate(R"({"type":"number","exclusiveMinimum":5})", "5");
  ASSERT(!r2.valid);
}

TEST(exclusive_maximum) {
  auto r = ata::validate(R"({"type":"number","exclusiveMaximum":10})", "9");
  ASSERT(r.valid);
  auto r2 = ata::validate(R"({"type":"number","exclusiveMaximum":10})", "10");
  ASSERT(!r2.valid);
}

TEST(multiple_of) {
  auto r = ata::validate(R"({"type":"number","multipleOf":3})", "9");
  ASSERT(r.valid);
  auto r2 = ata::validate(R"({"type":"number","multipleOf":3})", "10");
  ASSERT(!r2.valid);
}

// --- String constraints ---

TEST(min_length) {
  auto r = ata::validate(R"({"type":"string","minLength":3})", R"("abc")");
  ASSERT(r.valid);
  auto r2 = ata::validate(R"({"type":"string","minLength":3})", R"("ab")");
  ASSERT(!r2.valid);
}

TEST(max_length) {
  auto r = ata::validate(R"({"type":"string","maxLength":5})", R"("hello")");
  ASSERT(r.valid);
  auto r2 = ata::validate(R"({"type":"string","maxLength":5})", R"("helloo")");
  ASSERT(!r2.valid);
}

TEST(pattern) {
  auto r = ata::validate(R"({"type":"string","pattern":"^[a-z]+$"})", R"("abc")");
  ASSERT(r.valid);
  auto r2 = ata::validate(R"({"type":"string","pattern":"^[a-z]+$"})", R"("ABC")");
  ASSERT(!r2.valid);
}

// --- Array constraints ---

TEST(min_items) {
  auto r = ata::validate(R"({"type":"array","minItems":2})", "[1,2]");
  ASSERT(r.valid);
  auto r2 = ata::validate(R"({"type":"array","minItems":2})", "[1]");
  ASSERT(!r2.valid);
}

TEST(max_items) {
  auto r = ata::validate(R"({"type":"array","maxItems":3})", "[1,2,3]");
  ASSERT(r.valid);
  auto r2 = ata::validate(R"({"type":"array","maxItems":3})", "[1,2,3,4]");
  ASSERT(!r2.valid);
}

TEST(unique_items) {
  auto r = ata::validate(R"({"type":"array","uniqueItems":true})", "[1,2,3]");
  ASSERT(r.valid);
  auto r2 = ata::validate(R"({"type":"array","uniqueItems":true})", "[1,2,1]");
  ASSERT(!r2.valid);
}

TEST(items_schema) {
  auto r = ata::validate(R"({"type":"array","items":{"type":"number"}})", "[1,2,3]");
  ASSERT(r.valid);
  auto r2 = ata::validate(R"({"type":"array","items":{"type":"number"}})", R"([1,"a",3])");
  ASSERT(!r2.valid);
}

// --- Object constraints ---

TEST(required_properties) {
  auto schema = R"({"type":"object","required":["name","age"]})";
  auto r = ata::validate(schema, R"({"name":"mert","age":25})");
  ASSERT(r.valid);
  auto r2 = ata::validate(schema, R"({"name":"mert"})");
  ASSERT(!r2.valid);
  ASSERT(r2.errors[0].code == ata::error_code::required_property_missing);
}

TEST(properties_validation) {
  auto schema = R"({
    "type": "object",
    "properties": {
      "name": {"type": "string"},
      "age": {"type": "integer"}
    }
  })";
  auto r = ata::validate(schema, R"({"name":"mert","age":25})");
  ASSERT(r.valid);
  auto r2 = ata::validate(schema, R"({"name":123,"age":"old"})");
  ASSERT(!r2.valid);
}

TEST(additional_properties_false) {
  auto schema = R"({
    "type": "object",
    "properties": {"name": {"type": "string"}},
    "additionalProperties": false
  })";
  auto r = ata::validate(schema, R"({"name":"mert"})");
  ASSERT(r.valid);
  auto r2 = ata::validate(schema, R"({"name":"mert","extra":1})");
  ASSERT(!r2.valid);
}

TEST(additional_properties_schema) {
  auto schema = R"({
    "type": "object",
    "properties": {"name": {"type": "string"}},
    "additionalProperties": {"type": "number"}
  })";
  auto r = ata::validate(schema, R"({"name":"mert","score":100})");
  ASSERT(r.valid);
  auto r2 = ata::validate(schema, R"({"name":"mert","extra":"nope"})");
  ASSERT(!r2.valid);
}

TEST(min_max_properties) {
  auto r = ata::validate(R"({"type":"object","minProperties":2})", R"({"a":1,"b":2})");
  ASSERT(r.valid);
  auto r2 = ata::validate(R"({"type":"object","minProperties":2})", R"({"a":1})");
  ASSERT(!r2.valid);
}

// --- Enum / Const ---

TEST(enum_valid) {
  auto r = ata::validate(R"({"enum":["red","green","blue"]})", R"("green")");
  ASSERT(r.valid);
  auto r2 = ata::validate(R"({"enum":["red","green","blue"]})", R"("yellow")");
  ASSERT(!r2.valid);
}

TEST(enum_numbers) {
  auto r = ata::validate(R"({"enum":[1,2,3]})", "2");
  ASSERT(r.valid);
  auto r2 = ata::validate(R"({"enum":[1,2,3]})", "4");
  ASSERT(!r2.valid);
}

TEST(const_valid) {
  auto r = ata::validate(R"({"const":"hello"})", R"("hello")");
  ASSERT(r.valid);
  auto r2 = ata::validate(R"({"const":"hello"})", R"("world")");
  ASSERT(!r2.valid);
}

// --- Composition ---

TEST(all_of) {
  auto schema = R"({
    "allOf": [
      {"type": "number"},
      {"minimum": 5},
      {"maximum": 10}
    ]
  })";
  auto r = ata::validate(schema, "7");
  ASSERT(r.valid);
  auto r2 = ata::validate(schema, "3");
  ASSERT(!r2.valid);
}

TEST(any_of) {
  auto schema = R"({
    "anyOf": [
      {"type": "string"},
      {"type": "number"}
    ]
  })";
  auto r = ata::validate(schema, R"("hello")");
  ASSERT(r.valid);
  auto r2 = ata::validate(schema, "42");
  ASSERT(r2.valid);
  auto r3 = ata::validate(schema, "true");
  ASSERT(!r3.valid);
}

TEST(one_of) {
  auto schema = R"({
    "oneOf": [
      {"type": "number", "multipleOf": 3},
      {"type": "number", "multipleOf": 5}
    ]
  })";
  auto r = ata::validate(schema, "9");
  ASSERT(r.valid);
  auto r2 = ata::validate(schema, "10");
  ASSERT(r2.valid);
  auto r3 = ata::validate(schema, "15");  // matches both
  ASSERT(!r3.valid);
}

TEST(not_schema) {
  auto r = ata::validate(R"({"not":{"type":"string"}})", "42");
  ASSERT(r.valid);
  auto r2 = ata::validate(R"({"not":{"type":"string"}})", R"("hello")");
  ASSERT(!r2.valid);
}

// --- $ref ---

TEST(ref_defs) {
  auto schema = R"({
    "$defs": {
      "pos_int": {"type": "integer", "minimum": 0}
    },
    "type": "object",
    "properties": {
      "age": {"$ref": "#/$defs/pos_int"}
    }
  })";
  auto r = ata::validate(schema, R"({"age": 25})");
  ASSERT(r.valid);
  auto r2 = ata::validate(schema, R"({"age": -1})");
  ASSERT(!r2.valid);
}

// --- if/then/else ---

TEST(if_then_else) {
  auto schema = R"({
    "type": "object",
    "properties": {
      "type": {"type": "string"},
      "value": {}
    },
    "if": {
      "properties": {"type": {"const": "string"}}
    },
    "then": {
      "properties": {"value": {"type": "string"}}
    },
    "else": {
      "properties": {"value": {"type": "number"}}
    }
  })";
  auto r = ata::validate(schema, R"({"type":"string","value":"hello"})");
  ASSERT(r.valid);
  auto r2 = ata::validate(schema, R"({"type":"number","value":42})");
  ASSERT(r2.valid);
}

// --- Boolean schema ---

TEST(boolean_schema_true) {
  auto r = ata::validate("true", "42");
  ASSERT(r.valid);
}

TEST(boolean_schema_false) {
  auto r = ata::validate("false", "42");
  ASSERT(!r.valid);
}

// --- Invalid input ---

TEST(invalid_json) {
  auto r = ata::validate(R"({"type":"string"})", "{broken");
  ASSERT(!r.valid);
  ASSERT(r.errors[0].code == ata::error_code::invalid_json);
}

TEST(invalid_schema) {
  auto r = ata::validate("{broken", R"("hello")");
  ASSERT(!r.valid);
  ASSERT(r.errors[0].code == ata::error_code::invalid_schema);
}

// --- Compiled schema reuse ---

TEST(compiled_schema_reuse) {
  auto schema = ata::compile(R"({"type":"string","minLength":2})");
  ASSERT(schema);

  auto r1 = ata::validate(schema, R"("hello")");
  ASSERT(r1.valid);

  auto r2 = ata::validate(schema, R"("a")");
  ASSERT(!r2.valid);

  auto r3 = ata::validate(schema, "42");
  ASSERT(!r3.valid);
}

// --- patternProperties ---

TEST(pattern_properties) {
  auto schema = R"({
    "type": "object",
    "patternProperties": {
      "^S_": {"type": "string"},
      "^I_": {"type": "integer"}
    },
    "additionalProperties": false
  })";
  auto r = ata::validate(schema, R"({"S_name":"mert","I_age":25})");
  ASSERT(r.valid);
  auto r2 = ata::validate(schema, R"({"S_name":123})");
  ASSERT(!r2.valid);
  auto r3 = ata::validate(schema, R"({"unknown":1})");
  ASSERT(!r3.valid);
}

// --- format ---

TEST(format_email) {
  auto schema = R"({"type":"string","format":"email"})";
  auto r = ata::validate(schema, R"("user@example.com")");
  ASSERT(r.valid);
  auto r2 = ata::validate(schema, R"("not-an-email")");
  ASSERT(!r2.valid);
}

TEST(format_date) {
  auto schema = R"({"type":"string","format":"date"})";
  auto r = ata::validate(schema, R"("2026-03-21")");
  ASSERT(r.valid);
  auto r2 = ata::validate(schema, R"("not-a-date")");
  ASSERT(!r2.valid);
}

TEST(format_datetime) {
  auto schema = R"({"type":"string","format":"date-time"})";
  auto r = ata::validate(schema, R"("2026-03-21T10:30:00Z")");
  ASSERT(r.valid);
  auto r2 = ata::validate(schema, R"("nope")");
  ASSERT(!r2.valid);
}

TEST(format_uri) {
  auto schema = R"({"type":"string","format":"uri"})";
  auto r = ata::validate(schema, R"("https://example.com")");
  ASSERT(r.valid);
  auto r2 = ata::validate(schema, R"("not a uri")");
  ASSERT(!r2.valid);
}

TEST(format_ipv4) {
  auto schema = R"({"type":"string","format":"ipv4"})";
  auto r = ata::validate(schema, R"("192.168.1.1")");
  ASSERT(r.valid);
  auto r2 = ata::validate(schema, R"("nope")");
  ASSERT(!r2.valid);
}

TEST(format_uuid) {
  auto schema = R"({"type":"string","format":"uuid"})";
  auto r = ata::validate(schema, R"("550e8400-e29b-41d4-a716-446655440000")");
  ASSERT(r.valid);
  auto r2 = ata::validate(schema, R"("not-a-uuid")");
  ASSERT(!r2.valid);
}

TEST(format_hostname) {
  auto schema = R"({"type":"string","format":"hostname"})";
  auto r = ata::validate(schema, R"("example.com")");
  ASSERT(r.valid);
}

// --- $id / $ref ---

TEST(id_and_ref) {
  auto schema = R"({
    "$defs": {
      "address": {
        "$id": "#address",
        "type": "object",
        "properties": {
          "city": {"type": "string"}
        },
        "required": ["city"]
      }
    },
    "type": "object",
    "properties": {
      "home": {"$ref": "#/$defs/address"}
    }
  })";
  auto r = ata::validate(schema, R"({"home":{"city":"Istanbul"}})");
  ASSERT(r.valid);
  auto r2 = ata::validate(schema, R"({"home":{}})");
  ASSERT(!r2.valid);
}

// --- Empty schema (accepts everything) ---

TEST(empty_schema) {
  auto r = ata::validate("{}", "42");
  ASSERT(r.valid);
  auto r2 = ata::validate("{}", R"("hello")");
  ASSERT(r2.valid);
  auto r3 = ata::validate("{}", "null");
  ASSERT(r3.valid);
}

// --- Object enum/const compare member names exactly ---
// A key holding quote characters must not read as two members: the object
// {"a\":1,\"b": 2} is not {"a": 1, "b": 2}.

TEST(enum_object_key_with_quotes_is_not_two_members) {
  const char* schema = R"({"enum":[{"a":1,"b":2}]})";
  ASSERT(!ata::validate(schema, R"({"a\":1,\"b":2})").valid);
  ASSERT(ata::validate(schema, R"({"b":2,"a":1})").valid);
}

TEST(const_object_key_with_quotes_is_not_two_members) {
  const char* schema = R"({"const":{"a":1,"b":2}})";
  ASSERT(!ata::validate(schema, R"({"a\":1,\"b":2})").valid);
  ASSERT(ata::validate(schema, R"({"a":1,"b":2})").valid);
}

TEST(unique_items_tells_quoted_key_apart) {
  const char* schema = R"({"uniqueItems":true})";
  ASSERT(ata::validate(schema, R"([{"a":1,"b":2},{"a\":1,\"b":2}])").valid);
  ASSERT(!ata::validate(schema, R"([{"a":1},{"a":1}])").valid);
}

TEST(string_enum_tells_backslash_apart) {
  // The entry for a"b is the JSON text "a\"b"; the string a\"b (with a backslash) is another value.
  const char* schema = R"({"enum":["a\"b","c"]})";
  auto s = ata::compile(schema);
  ASSERT(ata::validate(s, R"("a\"b")").valid);
  ASSERT(!ata::validate(s, R"("a\\\"b")").valid);
  std::string doc = R"("a\\\"b")";
  std::string padded = doc + std::string(ata::REQUIRED_PADDING, ' ');
  ASSERT(!ata::is_valid_prepadded(s, padded.data(), doc.size()));
}

// --- Past the depth limit the document is rejected, not accepted ---

TEST(depth_limit_rejects_violation_below_it) {
  const char* schema = R"({"type":"object","properties":{"next":{"$ref":"#"},"data":{"type":"string","pattern":"^[A-Z]+$"}},"required":["data"]})";
  std::string doc = R"({"data":"lower"})";
  for (int i = 0; i < 80; i++) doc = R"({"data":"OK","next":)" + doc + "}";
  auto s = ata::compile(schema);
  ASSERT(!ata::validate(s, doc).valid);
  std::string padded = doc + std::string(ata::REQUIRED_PADDING, ' ');
  ASSERT(!ata::is_valid_prepadded(s, padded.data(), doc.size()));
}

// --- A value checked more than once is read once ---
// The text entry tried an On Demand reader that opened the same object once
// for each check of it. The second opening started where the first stopped,
// and at the parent's closing brace it read an empty object: a nested object
// with a count and properties was accepted with its properties unread.

TEST(text_entry_reads_a_counted_nested_object) {
  struct row { const char* schema; const char* doc; bool valid; };
  const row rows[] = {
    {R"({"type":"object","properties":{"n":{"type":"object","minProperties":1,"properties":{"x":{"type":"integer"}}}}})",
     R"({"pad":"some long padding text","n":{"x":"notint"}})", false},
    {R"({"type":"object","properties":{"n":{"type":"object","minProperties":1,"properties":{"x":{"type":"integer"}}}}})",
     R"({"pad":"some long padding text","n":{"x":7}})", true},
    {R"({"type":"object","properties":{"n":{"type":"object","maxProperties":5,"properties":{"x":{"type":"integer"}},"additionalProperties":false}}})",
     R"({"pad":"some long padding text","n":{"evil":1,"x":"notint"}})", false},
    {R"({"type":"array","items":{"type":"object","properties":{"n":{"type":"object","minProperties":1,"properties":{"x":{"type":"integer"}}}}}})",
     R"([{"pad":"some long padding text","n":{"x":"notint"}}])", false},
    {R"({"type":"object","properties":{"n":{"type":"object","required":["x"],"properties":{"x":{"type":"integer"}}}}})",
     R"({"pad":"some long padding text","n":{"x":"notint"}})", false},
    {R"({"type":"object","properties":{"a":{"type":"array","minItems":1,"maxItems":2,"items":{"type":"integer"}}}})",
     R"({"pad":"some long padding text","a":["notint"]})", false},
    {R"({"type":"object","properties":{"a":{"type":"array","minItems":1,"maxItems":2,"items":{"type":"integer"}}}})",
     R"({"pad":"some long padding text","a":[1,2]})", true},
  };
  for (const auto& r : rows) {
    auto s = ata::compile(r.schema);
    ASSERT(ata::validate(s, r.doc).valid == r.valid);
    std::string doc = r.doc;
    std::string padded = doc + std::string(ata::REQUIRED_PADDING, ' ');
    ASSERT(ata::is_valid_prepadded(s, padded.data(), doc.size()) == r.valid);
  }
}

// --- An integer too long for a double is Infinity to JSON.parse ---
// The C++ entries have no JS path behind them, so they answer by themselves:
// the document is JSON, and the number fails only where the schema asks
// about it as a number.

TEST(integer_past_a_double) {
  const std::string big = "1" + std::string(400, '0');
  const std::string pad = R"(,"pad":"xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"})";
  struct row { const char* schema; std::string doc; bool valid; };
  const row rows[] = {
    {R"({})", big, true},
    {R"({"type":"number"})", big, false},
    {R"({"type":"integer"})", big, false},
    {R"({"type":["number","string"]})", big, false},
    {R"({"type":"string"})", big, false},
    {R"({"minimum":0})", big, true},
    {R"({"maximum":0})", big, false},
    {R"({"minimum":0})", "-" + big, false},
    {R"({"maximum":0})", "-" + big, true},
    {R"({"multipleOf":2})", big, false},
    {R"({"const":1})", big, false},
    {R"({"enum":[1,"a"]})", big, false},
    {R"({"not":{"type":"number"}})", big, true},
    {R"({"minLength":1})", big, true},
    {R"({"uniqueItems":true})", "[" + big + "," + big + "]", false},
    {R"({"uniqueItems":true})", "[" + big + ",-" + big + "]", true},
    {R"({"type":"object","properties":{"b":{"type":"number"}}})", R"({"a":)" + big + pad, true},
    {R"({"type":"object","properties":{"a":{"type":"number"}}})", R"({"a":)" + big + pad, false},
    {R"({"type":"object","properties":{"a":{"type":"integer"}}})", R"({"a":)" + big + pad, false},
    {R"({"type":"object","properties":{"a":{"minLength":1}}})", R"({"a":)" + big + pad, true},
    {R"({"type":"object","properties":{"a":{}}})", R"({"a":)" + big + pad, true},
    {R"({"type":"object","minProperties":1,"properties":{"a":{"type":"number"}}})", R"({"a":)" + big + pad, false},
    {R"({"type":"object","minProperties":1})", R"({"a":)" + big + pad, true},
    {R"({"anyOf":[{"type":"number"},{"type":"string"}]})", big, false},
    {R"({"anyOf":[{"type":"number"},{"type":"object"}]})", R"({"a":)" + big + pad, true},
    {R"({"type":"array","items":{"type":"number"}})", "[1,2," + big + "]", false},
    {R"({"type":"array","items":{"type":"number"}})", "[1,2,1" + std::string(308, '0') + "]", true},
    {R"({"type":"number"})", "1" + std::string(308, '0'), true},
    {R"({"type":"integer"})", "1" + std::string(308, '0'), true},
    {R"({"type":"number"})", std::string(309, '9'), false},
    {R"({"type":"object","properties":{"a":{"type":"string"}}})", R"({"a":")" + big + "\"" + pad, true},
  };
  for (const auto& r : rows) {
    auto s = ata::compile(r.schema);
    auto v = ata::validate(s, r.doc);
    ASSERT(v.valid == r.valid);
    for (const auto& e : v.errors) ASSERT(e.message != "invalid JSON document");
    std::string padded = r.doc + std::string(ata::REQUIRED_PADDING, ' ');
    ASSERT(ata::is_valid_prepadded(s, padded.data(), r.doc.size()) == r.valid);
    ASSERT(ata::is_valid_buf(s, reinterpret_cast<const uint8_t*>(r.doc.data()), r.doc.size()) == r.valid);
  }
  // Still not JSON with such a number in it.
  auto any = ata::compile("{}");
  ASSERT(!ata::validate(any, "[" + big + "]x").valid);
  ASSERT(!ata::validate(any, "[" + big + ",]").valid);
  ASSERT(!ata::validate(any, "[0" + big + "]").valid);
}

// `1e400` is Infinity to JSON.parse as well, but the parser under the C++
// entries does not read a number written that way at all, so they refuse the
// document whatever the schema: right under "type": "number", and a refusal
// of JSON under {}. Pinned here so that a change in either shows.
TEST(exponent_past_a_double_is_refused) {
  ASSERT(!ata::validate(ata::compile(R"({"type":"number"})"), "1e400").valid);
  ASSERT(!ata::validate(ata::compile(R"({"type":"object","properties":{"a":{"type":"number"}}})"), R"({"a":1e400})").valid);
  ASSERT(!ata::validate(ata::compile("{}"), "1e400").valid);
}

// --- The verdict entries build no path and no message; validate() still does ---
// is_valid_prepadded and is_valid_buf walk the tree for the verdict alone.
// A caller that reads the errors has each one whole: its code, the path of
// the value and the message, the same as before the verdict walk existed.

TEST(errors_are_whole_where_they_are_read) {
  auto s = ata::compile(R"({"type":"object","required":["id"],"properties":{"id":{"type":"integer","minimum":1},"tags":{"type":"array","items":{"type":"string"}},"sub":{"type":"object","additionalProperties":false,"properties":{"x":{"const":1}}}},"patternProperties":{"^n_":{"type":"number"}}})");
  const std::string doc = R"({"id":0,"tags":["a",5],"sub":{"x":2,"y":1},"n_a":"s"})";
  auto r = ata::validate(s, doc);
  ASSERT(!r.valid);
  ASSERT(r.errors.size() == 5);
  struct want { ata::error_code code; const char* path; const char* message; const char* expected; const char* actual; };
  const want all[] = {
    {ata::error_code::minimum_violation, "/id", "value 0.000000 < minimum 1.000000", "", ""},
    {ata::error_code::type_mismatch, "/tags/1", "expected type string, got integer", "string", "integer"},
    {ata::error_code::const_mismatch, "/sub/x", "value does not match const", "", ""},
    {ata::error_code::additional_property_not_allowed, "/sub", "additional property not allowed: y", "", ""},
    {ata::error_code::type_mismatch, "/n_a", "expected type number, got string", "number", "string"},
  };
  for (size_t i = 0; i < 5 && i < r.errors.size(); i++) {
    ASSERT(r.errors[i].code == all[i].code);
    ASSERT(r.errors[i].path == all[i].path);
    ASSERT(r.errors[i].message == all[i].message);
    ASSERT(r.errors[i].expected == all[i].expected);
    ASSERT(r.errors[i].actual == all[i].actual);
  }
  ata::validate_options first; first.all_errors = false;
  auto one = ata::validate(s, doc, first);
  ASSERT(!one.valid && one.errors.size() == 1);
  ASSERT(one.errors[0].path == "/id" && one.errors[0].message == "value 0.000000 < minimum 1.000000");
  // The verdict entries agree, on the refusal and on a document that passes.
  const std::string good = R"({"id":3,"tags":["a","b"],"sub":{"x":1},"n_a":2.5,"other":null})";
  for (const std::string& d : {doc, good}) {
    std::string padded = d + std::string(ata::REQUIRED_PADDING, ' ');
    const bool v = ata::validate(s, d).valid;
    ASSERT(v == (&d == &good || d == good));
    ASSERT(ata::is_valid_prepadded(s, padded.data(), d.size()) == v);
    ASSERT(ata::is_valid_buf(s, reinterpret_cast<const uint8_t*>(d.data()), d.size()) == v);
  }
  // anyOf: the branches that fail leave nothing behind, the keyword's own error is whole.
  auto any = ata::compile(R"({"anyOf":[{"type":"string"},{"type":"object","properties":{"a":{"type":"integer"}}}]})");
  auto ra = ata::validate(any, R"({"a":"x"})");
  ASSERT(!ra.valid && ra.errors.size() == 1);
  ASSERT(ra.errors[0].code == ata::error_code::any_of_failed && ra.errors[0].path.empty() && ra.errors[0].message == "no anyOf subschema matched");
  ASSERT(ata::validate(any, R"({"a":1})").valid);
  // More names than are compared one by one: the map answers, the same.
  std::string props = "{";
  for (int i = 0; i < 40; i++) props += (i ? "," : "") + std::string("\"p") + std::to_string(i) + "\":{\"type\":\"integer\"}";
  auto wide = ata::compile(R"({"type":"object","additionalProperties":false,"properties":)" + props + "}}");
  ASSERT(ata::validate(wide, R"({"p0":1,"p39":2,"p17":3})").valid);
  auto rw = ata::validate(wide, R"({"p0":1,"p39":"x","q":3})");
  ASSERT(!rw.valid && rw.errors.size() == 2);
  ASSERT(rw.errors[0].path == "/p39" && rw.errors[1].message == "additional property not allowed: q");
  for (const char* d : {R"({"p0":1,"p39":2,"p17":3})", R"({"p0":1,"p39":"x"})", R"({"p0":1,"q":3})"}) {
    std::string t = d; std::string padded = t + std::string(ata::REQUIRED_PADDING, ' ');
    ASSERT(ata::is_valid_prepadded(wide, padded.data(), t.size()) == ata::validate(wide, t).valid);
  }
}

// The text entry used to run an On Demand reader of the plan first and then
// have the whole text checked. The reader opened the same value more than
// once, which left it in an error, and the check then reported "invalid JSON
// document" for documents that are JSON, valid ones among them. The reader
// is gone: the document is parsed once and walked. These rows are the ones
// that were misreported.
TEST(text_entry_does_not_call_a_document_invalid_json_after_its_plan) {
  auto s = ata::compile(R"({"type":"object","maxProperties":4,"required":["a"],"properties":{"a":{"type":"string"},"n":{"type":"object","minProperties":1}}})");
  ASSERT(static_cast<bool>(s));
  struct row { const char* doc; bool valid; };
  const row rows[] = {
    {R"({"a":"A","b":"cd"}                    )", true},
    {R"({"a":"A","n":{"x":1}}                    )", true},
    {R"({"n":{"x":1},"a":"A"}                    )", true},
    {R"({"a":"Ada","b":"cd","c":1,"d":"longer text"})", true},
    {R"({"b":1,"a":"A","n":{"x":[1,2,{"y":null}]}}  )", true},
    {R"({"a":"p","n":{}}                        )", false},
    {R"({"a":7,"b":"cd"}                      )", false},
    {R"({"b":"cd","c":1,"d":2,"e":3,"a":"A"}    )", false},
    {R"({"n":{"x":1},"b":"no a here, and long"} )", false},
  };
  for (const auto& r : rows) {
    const std::string t = r.doc;
    auto res = ata::validate(s, t);
    ASSERT(res.valid == r.valid);
    for (const auto& e : res.errors) ASSERT(e.message != "invalid JSON document");
    ASSERT(res.valid || !res.errors.empty());
    std::string padded = t + std::string(ata::REQUIRED_PADDING, ' ');
    ASSERT(ata::is_valid_prepadded(s, padded.data(), t.size()) == r.valid);
    ASSERT(ata::is_valid_buf(s, reinterpret_cast<const uint8_t*>(t.data()), t.size()) == r.valid);
  }
  auto empty_n = ata::validate(s, std::string(R"({"a":"p","n":{}}                        )"));
  ASSERT(empty_n.errors.size() == 1 && empty_n.errors[0].path == "/n");
  // Text that is not JSON is still called that.
  for (const char* d : {R"({"a":"A","b":"cd"}}                   )", R"({"a":"A","b":"cd",}                   )", R"({"a":"A" "b":"cd"}                    )"}) {
    auto res = ata::validate(s, std::string(d));
    ASSERT(!res.valid);
    ASSERT(res.errors.size() == 1 && res.errors[0].message == "invalid JSON document");
  }
}

// --- A name twice: the last value is the document's ---
// JSON.parse keeps the last value of a name. The C++ text entry has no JS
// path to hand such a document to, so it answers from the document with the
// last value of each name: errors of an earlier value do not stand, and a
// count takes the name once.
TEST(text_entry_reads_the_last_value_of_a_repeated_name) {
  struct row { const char* schema; const char* doc; bool valid; };
  const row rows[] = {
    {R"({"properties":{"pad":{"type":"string"}}})", R"({"pad":{},"pad":"a"})", true},
    {R"({"properties":{"pad":{"type":"string"}}})", R"({"pad":"a","pad":{}})", false},
    {R"({"properties":{"pad":{"type":"string"}}})", R"({"pad":1,"x":2,"pad":3,"pad":"a"})", true},
    {R"({"type":"object","properties":{"o":{"type":"object","properties":{"pad":{"type":"string"}}}}})", R"({"o":{"pad":1,"pad":"a"},"k":"some long padding text"})", true},
    {R"({"type":"object","properties":{"o":{"type":"object","properties":{"pad":{"type":"string"}}}}})", R"({"o":{"pad":1},"o":{"pad":"a"},"k":"some long padding text"})", true},
    {R"({"type":"object","properties":{"o":{"type":"object","properties":{"pad":{"type":"string"}}}}})", R"({"o":{"pad":"a"},"o":{"pad":1},"k":"some long padding text"})", false},
    {R"({"type":"object","minProperties":2})", R"({"name":"","name":"x"})", false},
    {R"({"type":"object","maxProperties":1})", R"({"name":"","name":"x"})", true},
    {R"({"type":"object","properties":{"a":{"enum":[1,2]}},"additionalProperties":false})", R"({"a":3,"a":2})", true},
    {R"({"type":"object","properties":{"a":{"enum":[1,2]}},"additionalProperties":false})", R"({"a":2,"a":3})", false},
    {R"({"anyOf":[{"properties":{"a":{"type":"integer"}}},{"required":["b"]}]})", R"({"a":"s","a":1})", true},
    {R"({"not":{"properties":{"a":{"type":"integer"}}}})", R"({"a":"s","a":1})", false},
    {R"({"type":"array","items":{"properties":{"a\"b":{"type":"integer"}}}})", R"([{"a\"b":"s","a\u0022b":1},{"a\"b":2}])", true},
    {R"({"properties":{"a":{"type":"integer"}}})", R"({"a":"s","a":12345678901234567890123})", true},
    {R"({"properties":{"a":{"type":"number","multipleOf":0.5}}})", R"({"a":"s","a":1.5e0})", true},
  };
  for (const auto& r : rows) {
    auto s = ata::compile(r.schema);
    ASSERT(static_cast<bool>(s));
    auto v = ata::validate(s, r.doc);
    ASSERT(v.valid == r.valid);
    ASSERT(v.valid || !v.errors.empty());
  }
  // An object of more names than are compared one by one.
  std::string many = "{";
  for (int i = 0; i < 40; i++) many += "\"k" + std::to_string(i) + "\":" + (i == 7 ? "\"s\"" : "1") + ",";
  many += R"("k7":2})";
  ASSERT(ata::validate(ata::compile(R"({"additionalProperties":{"type":"integer"}})"), many).valid);
  many.back() = ',';
  many += R"("k9":"s"})";
  ASSERT(!ata::validate(ata::compile(R"({"additionalProperties":{"type":"integer"}})"), many).valid);
}

// --- The names `required` lists ---
// A name listed twice is one name. A name listed there and not under
// `properties` is not declared, and additionalProperties: false refuses it,
// by the walk over the tokens as by the older reader.
TEST(byte_entries_required_names) {
  struct row { const char* schema; const char* doc; bool valid; };
  const row rows[] = {
    {R"({"type":"object","required":["a","a"]})", R"({"a":1}                                        )", true},
    {R"({"type":"object","required":["a","a"]})", R"({"b":1}                                        )", false},
    {R"({"type":"object","required":["a","b","a"],"properties":{"a":{"type":"integer"}}})", R"({"a":1,"b":2}                                  )", true},
    {R"({"type":"object","required":["a","b","a"],"properties":{"a":{"type":"integer"}}})", R"({"a":1}                                        )", false},
    {R"({"type":"object","required":["n"],"additionalProperties":false})", R"({"n":"xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"})", false},
    {R"({"type":"object","required":["n"],"additionalProperties":false})", R"({"\u006e":"xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"})", false},
    {R"({"type":"object","required":["n"],"additionalProperties":false})", R"({"n":1})", false},
    {R"({"type":"object","properties":{"o":{"type":"object","required":["n"],"additionalProperties":false}}})", R"({"o":{"n":"xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"}})", false},
    {R"({"type":"object","required":["a","n"],"properties":{"a":{"type":"string"},"n":{}},"additionalProperties":false})", R"({"a":"xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx","n":1})", true},
    {R"({"type":"object","required":["a","n"],"properties":{"a":{"type":"string"}},"additionalProperties":false})", R"({"a":"xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx","n":1})", false},
  };
  for (const auto& r : rows) {
    auto s = ata::compile(r.schema);
    const std::string doc = r.doc;
    ASSERT(ata::validate(s, doc).valid == r.valid);
    std::string padded = doc + std::string(ata::REQUIRED_PADDING, ' ');
    ASSERT(ata::is_valid_prepadded(s, padded.data(), doc.size()) == r.valid);
    ASSERT(ata::is_valid_buf(s, reinterpret_cast<const uint8_t*>(doc.data()), doc.size()) == r.valid);
  }
}

// --- The byte entries and a name twice ---
// ata::is_valid_buf and ata::is_valid_prepadded answer as ata::validate
// does. The walkers behind them mark a document they cannot answer as
// JSON.parse reads it (a name twice, a name written with an escape under a
// count bound, a number past the largest double) for the Node binding, which
// has the JS path answer. A C++ caller has none, and the mark went unread:
// {"n":true,"n":true} was accepted under minProperties: 2, by itself and
// under anyOf, so was {"a":<320 nines>,"a":1}, and any object whose name is
// written with an escape was refused under a count bound.
TEST(byte_entries_read_the_last_value_of_a_repeated_name) {
  const std::string nines(320, '9');
  const std::string huge = "1" + std::string(400, '0');
  struct row { std::string schema; std::string doc; bool valid; };
  const row rows[] = {
    {R"({"type":"object","minProperties":2})", "{\"a\":" + nines + ",\"a\":1}", false},
    {R"({"type":"object","minProperties":2})", "{\"a\":" + nines + ",\"b\":1}", true},
    {R"({"anyOf":[{"type":"object","minProperties":2}]})", R"({"n":true,"n":true})", false},
    {R"({"anyOf":[{"type":"object","minProperties":2}]})", R"({"n":true,"m":true})", true},
    {R"({"type":"object","minProperties":2})", R"({"n":true,"n":true})", false},
    {R"({"type":"object","maxProperties":1})", R"({"n":true,"n":true})", true},
    {R"({"type":"object","maxProperties":1})", R"({"n":true,"m":true})", false},
    {R"({"not":{"type":"object","minProperties":2}})", R"({"n":true,"n":true})", true},
    {R"({"type":"object","properties":{"pad":{"type":"string"}}})", R"({"pad":{},"pad":"a"})", true},
    {R"({"type":"object","properties":{"pad":{"type":"string"}}})", R"({"pad":"a","pad":{}})", false},
    {R"({"type":"object","properties":{"x":{"maximum":5}},"maxProperties":5})", R"({"x":6,"x":1})", true},
    {R"({"type":"object","properties":{"x":{"maximum":5}},"maxProperties":5})", R"({"x":1,"x":6})", false},
    {R"({"type":"object","properties":{"a":{"type":"number"}}})", "{\"a\":" + huge + ",\"a\":1}", true},
    {R"({"type":"object","properties":{"a":{"type":"number"}}})", "{\"a\":1,\"a\":" + huge + "}", false},
    {R"({"type":"object","properties":{"a":{"type":"number"}}})", "{\"a\":" + huge + "}", false},
    {R"({"type":"array","uniqueItems":true})", R"([{"a":1,"a":2},{"a":2}])", false},
    {R"({"type":"array","uniqueItems":true})", R"([{"a":1,"a":2},{"a":1}])", true},
    {R"({"enum":[{"a":1}]})", R"({"a":2,"a":1})", true},
    {R"({"enum":[{"a":1}]})", R"({"a":1,"a":2})", false},
    // A name written with an escape, under a count bound.
    {R"({"type":"object","minProperties":1})", R"({"\u0061":1})", true},
    {R"({"type":"object","maxProperties":2})", R"({"\u0061":1,"b":2})", true},
    {R"({"type":"object","maxProperties":1})", R"({"\u0061":1,"b":2})", false},
    {R"({"type":"object","minProperties":2})", R"({"\u0061":1,"a":2})", false},
    {R"({"type":"object","maxProperties":1})", R"({"\u0061":1,"a":2})", true},
    {R"({"type":"object","required":["key"],"minProperties":2,"maxProperties":2})", R"({"k\u0065y":1,"x":2})", true},
    {R"({"type":"object","required":["key"],"minProperties":2,"maxProperties":2})", R"({"k\u0065y":1,"key":2})", false},
    {R"({"type":"object","properties":{"n":{"type":"integer"}},"minProperties":1})", R"({"a\/b":"x","n":1})", true},
    {R"({"type":"object","properties":{"n":{"type":"integer"}},"minProperties":1})", R"({"a\/b":"x","n":"s"})", false},
  };
  // Twice over, so that a row is also asked after every other one.
  for (int round = 0; round < 2; round++) {
    for (const auto& r : rows) {
      auto s = ata::compile(r.schema);
      ASSERT(static_cast<bool>(s));
      for (const char* tail : {"", "                                        "}) {
        const std::string doc = r.doc + tail;
        ASSERT(ata::validate(s, doc).valid == r.valid);
        ASSERT(ata::is_valid_buf(s, reinterpret_cast<const uint8_t*>(doc.data()), doc.size()) == r.valid);
        for (const char fill : {'\0', ' ', '9', '"', '}'}) {
          std::string padded = doc + std::string(ata::REQUIRED_PADDING, fill);
          ASSERT(ata::is_valid_prepadded(s, padded.data(), doc.size()) == r.valid);
        }
      }
    }
  }
}

// --- The byte entries against validate() ---
// Count bounds, more than 64 properties and deep nesting were read by another
// walker up to 2.0.0-rc.11. Each document is asked whole, cut after each
// byte and with each byte replaced. The buffer is the document and its
// padding, no more, so a build with ATA_SANITIZE sees a read past either end.
TEST(byte_entries_answer_as_validate_for_counts_wide_lists_and_depth) {
  std::string wide = R"({"type":"object","required":["f0","f63"],"properties":{)";
  std::string wide_doc = "{", wide_rev = "{";
  for (int i = 0; i < 80; i++) {
    const std::string n = "\"f" + std::to_string(i) + "\":";
    wide += (i ? "," : "") + n + R"({"type":"integer"})";
    wide_doc += (i ? "," : "") + n + std::to_string(i);
    wide_rev += (i ? "," : "") + ("\"f" + std::to_string(79 - i) + "\":") + std::to_string(i);
  }
  const std::string tail = R"(},"additionalProperties":false)";
  const auto nested = [](int depth, const std::string& open, const std::string& inner, const std::string& close) {
    std::string s;
    for (int i = 0; i < depth; i++) s += open;
    s += inner;
    for (int i = 0; i < depth; i++) s += close;
    return s;
  };
  const auto deep_schema = [&](int d) { return nested(d, R"({"type":"object","minProperties":1,"properties":{"n":)", R"({"type":"integer","maximum":5})", "}}"); };
  const std::string count = R"({"type":"object","minProperties":2,"maxProperties":4,"properties":{"a":{"type":"integer"},"n":{"type":"object","minProperties":3}}})";
  struct row { std::string schema; std::vector<std::string> docs; };
  const row rows[] = {
    {count, {R"({"a":1})", R"({"a":1,"b":{"x":[1,{"y":2,"y":3}]}})", R"({"a":1,"a":2})", R"({"a":1,"b":2,"c":3,"d":4,"e":5})", R"({"a":1,"b":2,"c":3,"d":4,"d":5})",
             R"({"n":{"p":1,"q":{"r":1},"s":[]},"a":3})", R"({"n":{"p":1,"q":1,"q":2},"a":3})", R"({ "b" : "c:{" , "a" : "x" })", R"({"a":1,"\u0061":2})", "{}"}},
    {R"({"type":"object","minProperties":18})", {wide_doc + "}", R"({"a":1})", wide_doc + ",\"f0\":1}"}},
    {wide + tail + "}", {wide_doc + "}", wide_rev + "}", wide_doc + ",\"f7\":\"x\"}", wide_doc + ",\"g\":1}", wide_doc + ",\"f79\":\"x\",\"f79\":1}"}},
    {wide + tail + ",\"maxProperties\":70}", {wide_doc + "}", "{\"f0\":1,\"f63\":2}", "{\"f0\":1,\"f63\":2,\"f63\":3}"}},
    {deep_schema(60), {nested(60, "{\"n\":", "5", "}"), nested(60, "{\"n\":", "6", "}"), nested(60, "{\"n\":", "{}", "}"), nested(59, "{\"n\":", "{}", "}"), nested(60, "{\"n\":", "6,\"n\":5", "}")}},
    {R"({"type":"object","properties":{"v":{"type":"integer"}}})", {nested(70, "{\"v\":1,\"n\":", "[]", "}"), nested(70, "{\"v\":1,\"n\":", "[", "}"), "{\"v\":1,\"n\":" + nested(1100, "[", "", "]") + "}"}},
    {R"({"type":"array","maxItems":2})", {nested(47, "[", "", "]"), nested(48, "[", "", "]"), nested(49, "[", "1,2", "]"), nested(1023, "[", "", "]"), nested(1024, "[", "", "]")}},
  };
  const char swaps[] = {'"', '{', '}', '[', ']', ':', ',', '\\', ' ', '1', 'x', '\x01', '\xff'};
  for (const auto& r : rows) {
    auto s = ata::compile(r.schema);
    ASSERT(static_cast<bool>(s));
    const auto same = [&](const std::string& doc) {
      const bool want = ata::validate(s, doc).valid;
      std::unique_ptr<char[]> exact(new char[doc.size() + ata::REQUIRED_PADDING]);
      std::memcpy(exact.get(), doc.data(), doc.size());
      std::memset(exact.get() + doc.size(), '}', ata::REQUIRED_PADDING);
      return ata::is_valid_buf(s, reinterpret_cast<const uint8_t*>(doc.data()), doc.size()) == want &&
             ata::is_valid_prepadded(s, exact.get(), doc.size()) == want;
    };
    for (const auto& doc : r.docs) {
      ASSERT(same(doc));
      for (size_t i = 0; i < doc.size(); i++) {
        ASSERT(same(doc.substr(0, i)));
        for (const char c : swaps) { std::string d = doc; d[i] = c; ASSERT(same(d)); }
      }
    }
  }
}

// A schema text that gives a property twice holds the last one, on the tree
// walker, which reads up to 16 properties from a list and more from a map, and
// on the byte entries, whose plan is made from that list in the text's order.
TEST(a_property_given_twice_holds_its_last_schema) {
  for (const int more : {0, 30}) {
    std::string schema = R"({"type":"object","required":["z","a"],"properties":{"a":{"type":"string"},"b":{"type":"integer"},"a":{"type":"integer"})";
    for (int i = 0; i < more; i++) schema += ",\"p" + std::to_string(i) + "\":{\"type\":\"boolean\"}";
    auto s = ata::compile(schema + R"(},"additionalProperties":true})");
    ASSERT(static_cast<bool>(s));
    const std::pair<const char*, bool> docs[] = {{R"({"a":1,"b":2,"z":0})", true}, {R"({"z":0,"b":2,"a":1})", true}, {R"({"a":"x","b":2,"z":0})", false}, {R"({"a":1,"b":"x","z":0})", false}, {R"({"a":1,"b":2})", false}, {R"({"z":1,"b":2})", false}, {R"({"a":"x","a":1,"z":0})", true}};
    for (const auto& [doc, want] : docs) {
      const std::string d = doc;
      ASSERT(ata::validate(s, d).valid == want);
      ASSERT(ata::is_valid_buf(s, reinterpret_cast<const uint8_t*>(d.data()), d.size()) == want);
    }
  }
}

int main() {
  printf("\nata v%.*s - JSON Schema Validator Tests\n",
         static_cast<int>(ata::version().size()), ata::version().data());
  printf("=========================================\n\n");
  printf("\n%d/%d tests passed.\n\n", tests_passed, tests_run);
  return tests_passed == tests_run ? 0 : 1;
}
