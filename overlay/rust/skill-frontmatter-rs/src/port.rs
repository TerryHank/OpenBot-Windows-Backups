#![forbid(unsafe_code)]

use serde_json::json;
use serde_yaml_ng::Value;

fn header(text: &str) -> Option<&str> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let body = text
        .strip_prefix("---\n")
        .or_else(|| text.strip_prefix("---\r\n"))?;
    for (offset, _) in body.match_indices("\n---") {
        let tail = &body[offset + 4..];
        if tail.is_empty() || tail.starts_with('\n') || tail.starts_with("\r\n") {
            let yaml = &body[..offset];
            return Some(yaml.strip_suffix('\r').unwrap_or(yaml));
        }
    }
    None
}

fn js_space(c: char) -> bool {
    c == '\u{feff}' || (c.is_whitespace() && c != '\u{85}')
}

pub fn read_skill_frontmatter(text: String, slug: String) -> Result<serde_json::Value, String> {
    let Some(yaml) = header(&text) else {
        return Ok(json!({"problem": "frontmatterMissing"}));
    };
    let Ok(Value::Mapping(fields)) = serde_yaml_ng::from_str::<Value>(yaml) else {
        return Ok(json!({"problem": "frontmatterInvalid"}));
    };
    let description = fields
        .get("description")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .trim_matches(js_space);
    if description.is_empty() || description.encode_utf16().count() > 1024 {
        return Ok(json!({"problem": "descriptionLength"}));
    }
    if fields.get("name").and_then(Value::as_str) != Some(slug.as_str()) {
        return Ok(json!({"description": description, "problem": "nameMismatch"}));
    }
    Ok(json!({"description": description}))
}
