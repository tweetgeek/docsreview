//! Compares an answer with a sample of the IPC contract.

use serde_json::Value;

/// The same keys and the same kinds of values; null in the sample accepts anything.
pub fn assert_shape(actual: &Value, sample: &Value, at: &str) {
    match sample {
        Value::Null => {}
        Value::Object(fields) => {
            let actual = actual
                .as_object()
                .unwrap_or_else(|| panic!("{at}: {actual}"));
            let mut keys: Vec<&String> = actual.keys().collect();
            let mut expected: Vec<&String> = fields.keys().collect();
            keys.sort();
            expected.sort();
            assert_eq!(keys, expected, "{at}");
            for (key, value) in fields {
                assert_shape(&actual[key], value, &format!("{at}.{key}"));
            }
        }
        Value::Array(items) => {
            let actual = actual
                .as_array()
                .unwrap_or_else(|| panic!("{at}: {actual}"));
            assert!(!actual.is_empty(), "{at} is empty");
            for item in actual {
                assert_shape(item, &items[0], &format!("{at}[]"));
            }
        }
        _ => assert_eq!(
            std::mem::discriminant(actual),
            std::mem::discriminant(sample),
            "{at}: {actual}"
        ),
    }
}
