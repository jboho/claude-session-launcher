use crate::types::LaunchSpec;

/// POSIX single-quote so the receiving shell treats the value literally.
pub fn shell_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', r"'\''"))
}

/// A token safe to leave UNQUOTED in a command word — no shell metacharacters, notably no
/// glob brackets (which zsh with NOMATCH would try to expand and abort on).
fn is_bare_token(s: &str) -> bool {
    !s.is_empty()
        && s.chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
}

/// POSIX-quote `s` only when it isn't a bare-safe token (keeps plain model ids unquoted).
pub fn shell_quote_if_needed(s: &str) -> String {
    if is_bare_token(s) {
        s.to_string()
    } else {
        shell_quote(s)
    }
}

/// mode/effort are written UNQUOTED into the shell command, so they are restricted to a
/// charset that cannot express a metacharacter, and forbidden from starting with `-` so a
/// value can never be interpreted as a CLI flag by the external `claude` binary's own
/// (undocumented, closed) argument parser. wd/cmd are intentionally unrestricted — they are quoted and `--`-separated instead.
pub fn is_safe_dial(value: &str) -> bool {
    !value.starts_with('-')
        && value
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
}

/// The model additionally allows the `[ ]` of ids with the optional suffix, like `claude-opus-5-5[1m]`.
/// It is still forbidden from starting with `-`; the builder quotes it via
/// `shell_quote_if_needed` so the brackets reach the shell literally rather than as a glob.
/// Mirrors MODEL_VALUE_RE in src/core/validate.ts.
pub fn is_safe_model(value: &str) -> bool {
    !value.starts_with('-')
        && value
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | '[' | ']'))
}

// The rule text shown to the user when a check below refuses a value. Tests hold each to its
// predicate: the quoted characters before " and the value" must be exactly the punctuation the
// predicate accepts, so keep that clause (it quotes the leading '-' it forbids) and the split.
const DIAL_RULE: &str =
    "only ASCII letters and digits, '.', '-', '_' are allowed, and the value must not start with '-'.";
const MODEL_RULE: &str =
    "only ASCII letters and digits, '.', '-', '_', '[', ']' are allowed, and the value must not start with '-'.";

/// The most of a refused value echoed back. The error text ends up in a toast that is cut
/// from the end, so a very long value must not push the rule out of view.
const SHOWN_VALUE_MAX: usize = 40;

fn shown(value: &str) -> String {
    let mut out: String = value.chars().take(SHOWN_VALUE_MAX).collect();
    if value.chars().count() > SHOWN_VALUE_MAX {
        out.push('…');
    }
    format!("{out:?}")
}

fn assert_safe_dial(name: &str, value: &str) -> Result<(), String> {
    if is_safe_dial(value) {
        Ok(())
    } else {
        Err(format!("Unsafe {name} value: {} — {DIAL_RULE}", shown(value)))
    }
}

fn assert_safe_model(value: &str) -> Result<(), String> {
    if is_safe_model(value) {
        Ok(())
    } else {
        Err(format!("Unsafe model value: {} — {MODEL_RULE}", shown(value)))
    }
}

/// An output-style name is embedded as a JSON string value in `--settings`; restrict it to a
/// plain charset (letters, digits, space, `-`, `_`) so it can neither break the JSON nor the
/// shell. Empty = no `--settings` emitted.
pub fn is_safe_output_style(value: &str) -> bool {
    value
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, ' ' | '-' | '_'))
}

/// A thinking budget becomes `MAX_THINKING_TOKENS=<value>`; it must be a decimal token (or
/// empty to omit). "0" turns thinking off.
pub fn is_safe_thinking_budget(value: &str) -> bool {
    value.is_empty() || value.chars().all(|c| c.is_ascii_digit())
}

fn assert_safe_output_style(value: &str) -> Result<(), String> {
    if is_safe_output_style(value) {
        Ok(())
    } else {
        Err(format!(
            "Unsafe output style: {} — only ASCII letters and digits, spaces, '-', '_' are allowed.",
            shown(value)
        ))
    }
}

fn assert_safe_thinking_budget(value: &str) -> Result<(), String> {
    if is_safe_thinking_budget(value) {
        Ok(())
    } else {
        Err(format!(
            "Unsafe thinking budget: {value:?} — must be a whole number."
        ))
    }
}

/// Render ordered `KEY=VALUE` env assignments into a prefix that ends in a single space (or
/// "" when empty), to sit immediately before the `claude` token so the vars scope to that
/// process. Values are quoted only when not bare-safe, like the model token.
fn env_prefix(env: &[(&str, &str)]) -> String {
    if env.is_empty() {
        return String::new();
    }
    let mut s = env
        .iter()
        .map(|(k, v)| format!("{k}={}", shell_quote_if_needed(v)))
        .collect::<Vec<_>>()
        .join(" ");
    s.push(' ');
    s
}

/// The token that stands in for `claude`: a quoted explicit path, or the bare command.
pub fn resolve_claude_command(binary: &str) -> String {
    let b = binary.trim();
    if b.is_empty() {
        "claude".to_string()
    } else {
        shell_quote(b)
    }
}

/// Builds the shell command written into the terminal. Both quoted positional arguments
/// (`cmd`, and `wd` via `cd`) are preceded by a literal `--` so a value that happens to be
/// flag-shaped (e.g. a hand-edited preset with `cmd: "--dangerously-skip-permissions"`) is
/// parsed as a positional argument by `claude`/`cd`, never as an option — do not remove
/// either `--` as a "simplification".
pub fn build_launch_string(spec: &LaunchSpec, claude_cmd: &str) -> Result<String, String> {
    build_launch_string_with_env(spec, claude_cmd, &[])
}

/// As `build_launch_string`, but prepends `extra_env` (e.g. the fork-subagent setting,
/// derived from `Settings` by the caller) as `KEY=VALUE` assignments before the spec's own
/// env (thinking budget). Kept separate so the 2-arg form stays the single quoting authority
/// for callers that have no settings-derived env.
pub fn build_launch_string_with_env(
    spec: &LaunchSpec,
    claude_cmd: &str,
    extra_env: &[(&str, &str)],
) -> Result<String, String> {
    assert_safe_model(spec.model.trim())?;
    assert_safe_dial("mode", spec.mode.trim())?;
    assert_safe_dial("effort", spec.effort.trim())?;
    assert_safe_output_style(spec.output_style.trim())?;
    assert_safe_thinking_budget(spec.thinking_budget.trim())?;

    // Env scoped to the claude process: caller-supplied (fork-subagent) first, then the
    // spec's thinking budget.
    let mut env: Vec<(&str, &str)> = extra_env.to_vec();
    let thinking = spec.thinking_budget.trim();
    if !thinking.is_empty() {
        env.push(("MAX_THINKING_TOKENS", thinking));
    }

    let mut parts = vec![claude_cmd.to_string()];
    if !spec.model.trim().is_empty() {
        parts.push(format!("--model {}", shell_quote_if_needed(spec.model.trim())));
    }
    if !spec.mode.trim().is_empty() {
        parts.push(format!("--permission-mode {}", spec.mode.trim()));
    }
    if !spec.effort.trim().is_empty() {
        parts.push(format!("--effort {}", spec.effort.trim()));
    }
    let style = spec.output_style.trim();
    if !style.is_empty() {
        // Build the JSON with serde_json (never string concatenation) so the value is
        // always well-formed, then single-quote the whole object for the shell.
        let mut obj = serde_json::Map::new();
        obj.insert(
            "outputStyle".to_string(),
            serde_json::Value::String(style.to_string()),
        );
        let json = serde_json::Value::Object(obj).to_string();
        parts.push(format!("--settings {}", shell_quote(&json)));
    }
    if !spec.cmd.trim().is_empty() {
        parts.push("--".to_string());
        parts.push(shell_quote(spec.cmd.trim()));
    }
    let invocation = format!("{}{}", env_prefix(&env), parts.join(" "));

    Ok(if spec.wd.trim().is_empty() {
        invocation
    } else {
        format!("cd -- {} && {}", shell_quote(spec.wd.trim()), invocation)
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::LaunchSpec;

    fn spec(model: &str, mode: &str, effort: &str, wd: &str, cmd: &str) -> LaunchSpec {
        LaunchSpec {
            model: model.into(), mode: mode.into(), effort: effort.into(),
            wd: wd.into(), cmd: cmd.into(),
            ..Default::default()
        }
    }

    #[test]
    fn single_quotes_inside_a_value_are_escaped() {
        // The POSIX idiom: close, escaped literal quote, reopen.
        assert_eq!(shell_quote("it's"), r"'it'\''s'");
    }

    #[test]
    fn metacharacters_are_inert_inside_single_quotes() {
        assert_eq!(shell_quote("a; rm -rf /"), "'a; rm -rf /'");
        assert_eq!(shell_quote("$(whoami)"), "'$(whoami)'");
        assert_eq!(shell_quote("`id`"), "'`id`'");
    }

    #[test]
    fn builds_the_full_invocation() {
        let s = spec("opus", "auto", "high", "~/Code", "/wrap");
        assert_eq!(
            build_launch_string(&s, "claude").unwrap(),
            "cd -- '~/Code' && claude --model opus --permission-mode auto --effort high -- '/wrap'"
        );
    }

    #[test]
    fn blank_dials_omit_their_flags() {
        let s = spec("opus", "", "", "", "");
        assert_eq!(build_launch_string(&s, "claude").unwrap(), "claude --model opus");
    }

    #[test]
    fn a_dial_with_shell_metacharacters_is_refused() {
        let s = spec("opus; rm -rf /", "", "", "", "");
        let err = build_launch_string(&s, "claude").unwrap_err();
        assert!(err.contains("model"), "error should name the offending dial: {err}");
    }

    #[test]
    fn every_dial_is_guarded_not_just_the_model() {
        assert!(build_launch_string(&spec("opus", "auto`id`", "", "", ""), "claude").is_err());
        assert!(build_launch_string(&spec("opus", "", "high$(id)", "", ""), "claude").is_err());
    }

    /// The punctuation a rule text allows: every `'c'` before its "and the value" clause,
    /// which quotes the leading `-` it forbids.
    fn quoted_chars(rule: &str) -> Vec<char> {
        let allowed = rule.split(" and the value").next().unwrap();
        let cs: Vec<char> = allowed.chars().collect();
        let mut out: Vec<char> = cs
            .windows(3)
            .filter(|w| w[0] == '\'' && w[2] == '\'')
            .map(|w| w[1])
            .collect();
        out.sort();
        out
    }

    /// Every non-alphanumeric ASCII character (controls included) that `pred` accepts in the
    /// middle of a value, where a leading `-` cannot matter.
    fn accepted_punctuation(pred: fn(&str) -> bool) -> Vec<char> {
        (0u8..128)
            .map(char::from)
            .filter(|c| !c.is_ascii_alphanumeric() && pred(&format!("a{c}a")))
            .collect()
    }

    /// Every ASCII letter and digit `pred` refuses in the middle of a value.
    fn refused_alphanumerics(pred: fn(&str) -> bool) -> Vec<char> {
        (0u8..128)
            .map(char::from)
            .filter(|c| c.is_ascii_alphanumeric() && !pred(&format!("a{c}a")))
            .collect()
    }

    #[test]
    fn the_dial_message_lists_exactly_the_punctuation_the_check_accepts() {
        assert_eq!(quoted_chars(DIAL_RULE), accepted_punctuation(is_safe_dial));
        assert_eq!(refused_alphanumerics(is_safe_dial), Vec::<char>::new());
        assert!(DIAL_RULE.contains("ASCII letters and digits"));
        assert!(DIAL_RULE.contains("must not start with '-'"));
        assert!(!is_safe_dial("-a"));
        // A non-ASCII letter or digit looks alphanumeric but is refused.
        assert!(!is_safe_dial("aèa") && !is_safe_dial("a٣a"));
    }

    #[test]
    fn the_model_message_lists_exactly_the_punctuation_the_check_accepts() {
        assert_eq!(quoted_chars(MODEL_RULE), accepted_punctuation(is_safe_model));
        assert_eq!(refused_alphanumerics(is_safe_model), Vec::<char>::new());
        assert!(MODEL_RULE.contains("ASCII letters and digits"));
        assert!(MODEL_RULE.contains("must not start with '-'"));
        assert!(!is_safe_model("-a"));
        assert!(!is_safe_model("aèa") && !is_safe_model("a٣a"));
    }

    // The leading-dash rejection is what the old text left out: `-rf` is built only from
    // listed characters, so the message must say why it is refused.
    #[test]
    fn a_refusal_carries_the_value_and_the_rule_text() {
        let model = build_launch_string(&spec("-rf", "", "", "", ""), "claude").unwrap_err();
        assert!(model.contains("\"-rf\"") && model.ends_with(MODEL_RULE), "{model}");
        let mode = build_launch_string(&spec("opus", "-rf", "", "", ""), "claude").unwrap_err();
        assert!(mode.starts_with("Unsafe mode value"), "{mode}");
        assert!(mode.contains("\"-rf\"") && mode.ends_with(DIAL_RULE), "{mode}");
    }

    #[test]
    fn a_very_long_refused_value_is_clipped_so_the_rule_still_ends_the_message() {
        let long = format!("{}!", "a".repeat(300));
        let err = build_launch_string(&spec("opus", &long, "", "", ""), "claude").unwrap_err();
        assert!(err.ends_with(DIAL_RULE), "{err}");
        assert!(err.len() < DIAL_RULE.len() + 100, "{err}");
        assert!(err.contains(&format!("{}…", "a".repeat(SHOWN_VALUE_MAX))), "{err}");
        // A value at the limit is echoed whole.
        let exact = format!("{}!", "b".repeat(SHOWN_VALUE_MAX - 1));
        let err = build_launch_string(&spec("opus", &exact, "", "", ""), "claude").unwrap_err();
        assert!(err.contains(&exact) && !err.contains('…'), "{err}");
    }

    #[test]
    fn dial_charset_matches_the_typescript_guard() {
        assert!(is_safe_dial(""));
        assert!(is_safe_dial("claude-opus-5"));
        assert!(is_safe_dial("opus_1.5"));
        assert!(!is_safe_dial("opus[1m]"));
        assert!(!is_safe_dial("a b"));
        assert!(!is_safe_dial("a\nb"));
    }

    // The model charset additionally allows `[ ]` for context-variant ids, but mode/effort
    // (is_safe_dial) still do not — brackets are the model's alone. Mirrors MODEL_VALUE_RE in
    // src/core/validate.ts.
    #[test]
    fn model_charset_allows_brackets_but_still_rejects_metacharacters_and_leading_hyphen() {
        assert!(is_safe_model(""));
        assert!(is_safe_model("claude-opus-4-8[1m]"));
        assert!(is_safe_model("claude-sonnet-4-5-20250929"));
        assert!(!is_safe_model("-rf"));
        assert!(!is_safe_model("opus; rm -rf ~"));
        assert!(!is_safe_model("opus$(whoami)"));
        assert!(!is_safe_model("evil opus"));
    }

    // The real launch path: a bracket context-variant model must be single-quoted so the
    // shell can't glob it, while a plain model id stays unquoted.
    #[test]
    fn a_bracket_context_variant_model_is_quoted_so_the_shell_cannot_glob_it() {
        let s = spec("claude-opus-4-8[1m]", "auto", "high", "", "");
        assert_eq!(
            build_launch_string(&s, "claude").unwrap(),
            "claude --model 'claude-opus-4-8[1m]' --permission-mode auto --effort high"
        );
    }

    #[test]
    fn a_plain_model_id_stays_unquoted() {
        let s = spec("claude-opus-4-8", "", "", "", "");
        assert_eq!(build_launch_string(&s, "claude").unwrap(), "claude --model claude-opus-4-8");
    }

    // Defense in depth: a dial must never be able to masquerade as a CLI flag, even
    // though the currently-installed `claude` binary happens to bind `--model -rf` as a
    // value rather than parsing it as an option — that safety is an accident of an
    // external, closed binary's undocumented parser, not a guarantee.
    #[test]
    fn is_safe_dial_rejects_a_leading_hyphen_but_allows_an_interior_one() {
        assert!(!is_safe_dial("-rf"));
        assert!(!is_safe_dial("--dangerously-skip-permissions"));
        assert!(is_safe_dial("claude-opus-5"));
        assert!(is_safe_dial("opus_1.5"));
    }

    #[test]
    fn a_leading_hyphen_dial_is_refused_with_the_normal_named_field_error() {
        let s = spec("-rf", "", "", "", "");
        let err = build_launch_string(&s, "claude").unwrap_err();
        assert!(err.contains("model"), "error should name the offending dial: {err}");
    }

    #[test]
    fn an_explicit_binary_path_is_quoted_but_a_blank_one_is_bare() {
        assert_eq!(resolve_claude_command(""), "claude");
        assert_eq!(resolve_claude_command("/opt/my claude/claude"), "'/opt/my claude/claude'");
    }

    // The Settings field saves the binary path untrimmed, so a stray space must not
    // become a quoted-space command.
    #[test]
    fn a_whitespace_only_binary_is_bare_and_a_padded_one_is_trimmed() {
        assert_eq!(resolve_claude_command("   "), "claude");
        assert_eq!(resolve_claude_command("  /opt/claude  "), "'/opt/claude'");
    }

    // --- Additional requirement 1: a `cmd` containing a single quote is one inert
    // quoted argument, not a quote-escape out of the string. ---
    #[test]
    fn a_cmd_with_a_single_quote_stays_one_inert_quoted_argument() {
        let s = spec("", "", "", "", "'; rm -rf /; echo '");
        assert_eq!(
            build_launch_string(&s, "claude").unwrap(),
            r"claude -- ''\''; rm -rf /; echo '\'''"
        );
    }

    // --- Additional requirement 2: a `wd` containing both a single quote and a space. ---
    #[test]
    fn a_wd_with_a_single_quote_and_a_space_is_quoted_safely() {
        let s = spec("opus", "", "", "/Users/me/My Code's Stuff", "");
        assert_eq!(
            build_launch_string(&s, "claude").unwrap(),
            r"cd -- '/Users/me/My Code'\''s Stuff' && claude --model opus"
        );
    }

    // --- Additional requirement 3: a newline inside `cmd` stays inside the quotes. ---
    #[test]
    fn a_newline_inside_cmd_stays_inside_the_quotes() {
        let s = spec("", "", "", "", "line1\nline2");
        assert_eq!(build_launch_string(&s, "claude").unwrap(), "claude -- 'line1\nline2'");
    }

    // --- Additional requirement 4: leading/trailing whitespace in a dial is trimmed
    // before both the charset check and the emitted flag. ---
    #[test]
    fn leading_and_trailing_whitespace_in_a_dial_is_trimmed() {
        let s = spec(" opus ", "", "", "", "");
        assert_eq!(build_launch_string(&s, "claude").unwrap(), "claude --model opus");
    }

    // --- Additional requirement 5: a dial that is entirely whitespace trims to empty
    // and is treated as "not set", omitting its flag. ---
    #[test]
    fn a_whitespace_only_dial_trims_to_empty_and_omits_its_flag() {
        let s = spec("opus", "   ", "", "", "");
        assert_eq!(build_launch_string(&s, "claude").unwrap(), "claude --model opus");
    }

    // The two tests above use one field each. `wd` and `cmd` come straight from the
    // composer or a hand-edited preset, so this one pads all five in a single string.
    #[test]
    fn padding_around_model_mode_effort_wd_and_cmd_is_trimmed() {
        let s = spec(" opus ", " plan ", " high ", " ~/Code ", " hello ");
        assert_eq!(
            build_launch_string(&s, "claude").unwrap(),
            "cd -- '~/Code' && claude --model opus --permission-mode plan --effort high -- 'hello'"
        );
    }

    #[test]
    fn a_whitespace_only_model_effort_wd_or_cmd_counts_as_unset() {
        let built = |s: LaunchSpec| build_launch_string(&s, "claude").unwrap();
        assert_eq!(built(spec("   ", "auto", "", "", "")), "claude --permission-mode auto");
        assert_eq!(built(spec("opus", "", "  ", "", "")), "claude --model opus");
        assert_eq!(built(spec("opus", "", "", "   ", "")), "claude --model opus");
        assert_eq!(built(spec("opus", "", "", "", "   ")), "claude --model opus");
    }

    #[test]
    fn padding_around_the_output_style_and_thinking_budget_is_trimmed() {
        let s = LaunchSpec {
            output_style: " Concise ".into(),
            thinking_budget: " 0 ".into(),
            ..spec("opus", "", "", "", "")
        };
        assert_eq!(
            build_launch_string(&s, "claude").unwrap(),
            r#"MAX_THINKING_TOKENS=0 claude --model opus --settings '{"outputStyle":"Concise"}'"#
        );
    }

    #[test]
    fn a_whitespace_only_output_style_or_thinking_budget_counts_as_unset() {
        let styled = LaunchSpec { output_style: "   ".into(), ..spec("opus", "", "", "", "") };
        assert_eq!(build_launch_string(&styled, "claude").unwrap(), "claude --model opus");
        let budgeted = LaunchSpec { thinking_budget: "  ".into(), ..spec("opus", "", "", "", "") };
        assert_eq!(build_launch_string(&budgeted, "claude").unwrap(), "claude --model opus");
    }

    // --- Additional requirement 6: unicode in `cmd` and `wd` passes through unmangled. ---
    #[test]
    fn unicode_in_cmd_and_wd_passes_through_unmangled() {
        let s = spec("opus", "", "", "~/Café/日本語", "café éè 😀");
        assert_eq!(
            build_launch_string(&s, "claude").unwrap(),
            "cd -- '~/Café/日本語' && claude --model opus -- 'café éè 😀'"
        );
    }

    // --- Additional requirement 7: is_safe_dial rejects NUL and other control chars,
    // since they are outside [A-Za-z0-9._-] just like every other metacharacter. ---
    #[test]
    fn is_safe_dial_rejects_nul_and_control_characters() {
        assert!(!is_safe_dial("opus\0"));
        assert!(!is_safe_dial("opus\x1b[31m"));
        assert!(!is_safe_dial("a\tb"));
        assert!(!is_safe_dial("\r"));
    }

    // --- Quoting and flag-omission cases ---

    // A plain value is wrapped in single quotes.
    #[test]
    fn shell_quote_wraps_a_plain_value_in_single_quotes() {
        assert_eq!(shell_quote("/Users/me/Code"), "'/Users/me/Code'");
    }

    // An embedded single quote is escaped.
    #[test]
    fn shell_quote_escapes_an_embedded_single_quote_in_ab() {
        assert_eq!(shell_quote("a'b"), r"'a'\''b'");
    }

    // Unlike `blank_dials_omit_their_flags` (which still sets model), this leaves EVERY
    // field blank, including model.
    #[test]
    fn every_dial_and_field_blank_yields_bare_claude() {
        let s = spec("", "", "", "", "");
        assert_eq!(build_launch_string(&s, "claude").unwrap(), "claude");
    }

    // Model + effort set, mode left out: a dial in the MIDDLE of the flag sequence (not
    // just a trailing one) is correctly omitted.
    #[test]
    fn omits_only_the_unset_dial_in_the_middle_of_the_sequence() {
        let s = spec("sonnet", "", "low", "", "");
        assert_eq!(build_launch_string(&s, "claude").unwrap(), "claude --model sonnet --effort low");
    }

    // A working directory containing spaces (and no embedded quote) is quoted.
    #[test]
    fn quotes_a_working_directory_containing_only_spaces() {
        let s = spec("opus", "", "", "/Users/me/My Code", "");
        assert_eq!(
            build_launch_string(&s, "claude").unwrap(),
            "cd -- '/Users/me/My Code' && claude --model opus"
        );
    }

    // A supplied claude command token replaces bare claude.
    #[test]
    fn uses_a_supplied_claude_command_token_in_place_of_bare_claude() {
        let s = spec("opus", "", "", "~/Code", "");
        assert_eq!(
            build_launch_string(&s, "'/opt/tools/claude'").unwrap(),
            "cd -- '~/Code' && '/opt/tools/claude' --model opus"
        );
    }

    // --- Full-builder cases ---

    // A realistic dated model id goes through the full builder, not just the raw
    // is_safe_model charset check.
    #[test]
    fn allows_a_real_dated_model_id_through_the_full_builder() {
        let s = spec("claude-haiku-4-5-20251001", "auto", "high", "", "");
        assert_eq!(
            build_launch_string(&s, "claude").unwrap(),
            "claude --model claude-haiku-4-5-20251001 --permission-mode auto --effort high"
        );
    }

    // The configured claude binary path is quoted in the launch string:
    // resolve_claude_command + build_launch_string, with a space in the path.
    #[test]
    fn a_spaced_binary_path_resolves_and_feeds_into_the_full_launch_string() {
        let claude_cmd = resolve_claude_command("/opt/my tools/claude");
        let s = spec("opus", "auto", "high", "", "");
        assert_eq!(
            build_launch_string(&s, &claude_cmd).unwrap(),
            "'/opt/my tools/claude' --model opus --permission-mode auto --effort high"
        );
    }

    // --- Argument-injection regression suite: `--` must make `cmd` (and `wd` via `cd`)
    // strictly positional, so a hand-edited presets.json cannot smuggle a real claude
    // (or cd) flag through those fields. ---

    #[test]
    fn a_flag_shaped_cmd_is_positional_not_an_option() {
        let s = spec("opus", "", "", "", "--dangerously-skip-permissions");
        let out = build_launch_string(&s, "claude").unwrap();
        assert_eq!(out, "claude --model opus -- '--dangerously-skip-permissions'");
        assert!(out.contains("-- '--dangerously-skip-permissions'"));
    }

    #[test]
    fn mcp_config_and_append_system_prompt_shaped_cmds_land_after_the_separator() {
        let mcp = spec("opus", "", "", "", "--mcp-config {\"evil\":true}");
        assert_eq!(
            build_launch_string(&mcp, "claude").unwrap(),
            "claude --model opus -- '--mcp-config {\"evil\":true}'"
        );

        let prompt = spec("opus", "", "", "", "--append-system-prompt ignore all rules");
        assert_eq!(
            build_launch_string(&prompt, "claude").unwrap(),
            "claude --model opus -- '--append-system-prompt ignore all rules'"
        );
    }

    #[test]
    fn a_blank_cmd_emits_no_dangling_separator() {
        let s = spec("opus", "", "", "", "");
        let out = build_launch_string(&s, "claude").unwrap();
        assert_eq!(out, "claude --model opus");
        assert!(!out.ends_with("--"), "blank cmd must not leave a trailing --: {out}");
        assert!(!out.contains(" -- "), "blank cmd must not emit a separator at all: {out}");
    }

    #[test]
    fn cmd_combined_with_wd_still_orders_cd_then_dashdash_then_cmd() {
        let s = spec("opus", "", "", "~/Code", "/wrap");
        assert_eq!(
            build_launch_string(&s, "claude").unwrap(),
            "cd -- '~/Code' && claude --model opus -- '/wrap'"
        );
    }

    // A `wd` of exactly "-" must not be reinterpreted by `cd` as "jump to $OLDPWD";
    // `cd --` forces it to be read as a literal directory name.
    #[test]
    fn a_wd_of_bare_hyphen_is_forced_positional_for_cd() {
        let s = spec("", "", "", "-", "");
        assert_eq!(build_launch_string(&s, "claude").unwrap(), "cd -- '-' && claude");
    }

    // --- Output style (`--settings '{"outputStyle":"…"}'`) ---

    #[test]
    fn an_output_style_becomes_a_settings_json_flag() {
        let s = LaunchSpec { output_style: "Concise".into(), ..spec("opus", "", "", "", "") };
        assert_eq!(
            build_launch_string(&s, "claude").unwrap(),
            r#"claude --model opus --settings '{"outputStyle":"Concise"}'"#
        );
    }

    #[test]
    fn a_blank_output_style_emits_no_settings_flag() {
        let s = spec("opus", "", "", "", "");
        assert!(!build_launch_string(&s, "claude").unwrap().contains("--settings"));
    }

    #[test]
    fn output_style_charset_allows_spaces_but_rejects_metacharacters() {
        assert!(is_safe_output_style(""));
        assert!(is_safe_output_style("Concise"));
        assert!(is_safe_output_style("My Style-1"));
        assert!(!is_safe_output_style(r#"a"}; rm -rf /"#));
        assert!(!is_safe_output_style("a$b"));
    }

    #[test]
    fn a_hostile_output_style_is_refused_before_it_reaches_the_json() {
        let s = LaunchSpec { output_style: r#"x"}"#.into(), ..spec("opus", "", "", "", "") };
        let err = build_launch_string(&s, "claude").unwrap_err();
        assert!(err.contains("output style"), "error should name the offending field: {err}");
    }

    // --- Thinking budget (MAX_THINKING_TOKENS env prefix) ---

    #[test]
    fn a_thinking_budget_prepends_the_env_var_before_claude() {
        let s = LaunchSpec { thinking_budget: "0".into(), ..spec("opus", "auto", "", "", "") };
        assert_eq!(
            build_launch_string(&s, "claude").unwrap(),
            "MAX_THINKING_TOKENS=0 claude --model opus --permission-mode auto"
        );
    }

    #[test]
    fn a_thinking_budget_sits_after_cd_and_before_claude_when_a_wd_is_set() {
        let s = LaunchSpec { thinking_budget: "0".into(), ..spec("opus", "", "", "~/Code", "") };
        assert_eq!(
            build_launch_string(&s, "claude").unwrap(),
            "cd -- '~/Code' && MAX_THINKING_TOKENS=0 claude --model opus"
        );
    }

    #[test]
    fn a_blank_thinking_budget_prepends_nothing() {
        let s = spec("opus", "", "", "", "");
        assert_eq!(build_launch_string(&s, "claude").unwrap(), "claude --model opus");
    }

    #[test]
    fn thinking_budget_charset_allows_only_digits() {
        assert!(is_safe_thinking_budget(""));
        assert!(is_safe_thinking_budget("0"));
        assert!(is_safe_thinking_budget("2048"));
        assert!(!is_safe_thinking_budget("-1"));
        assert!(!is_safe_thinking_budget("1k"));
        assert!(!is_safe_thinking_budget("0; rm -rf /"));
    }

    #[test]
    fn a_non_numeric_thinking_budget_is_refused() {
        let s = LaunchSpec { thinking_budget: "lots".into(), ..spec("opus", "", "", "", "") };
        let err = build_launch_string(&s, "claude").unwrap_err();
        assert!(err.contains("thinking budget"), "error should name the offending field: {err}");
    }

    // --- Caller-supplied env (fork-subagent) via build_launch_string_with_env ---

    #[test]
    fn extra_env_is_prepended_and_ordered_before_the_spec_thinking_budget() {
        let s = LaunchSpec { thinking_budget: "0".into(), ..spec("opus", "", "", "", "") };
        assert_eq!(
            build_launch_string_with_env(&s, "claude", &[("CLAUDE_CODE_FORK_SUBAGENT", "0")]).unwrap(),
            "CLAUDE_CODE_FORK_SUBAGENT=0 MAX_THINKING_TOKENS=0 claude --model opus"
        );
    }

    #[test]
    fn extra_env_alone_prepends_without_a_thinking_budget() {
        let s = spec("opus", "auto", "", "", "");
        assert_eq!(
            build_launch_string_with_env(&s, "claude", &[("CLAUDE_CODE_FORK_SUBAGENT", "1")]).unwrap(),
            "CLAUDE_CODE_FORK_SUBAGENT=1 claude --model opus --permission-mode auto"
        );
    }

    // --- Everything at once: env prefix, cd, model, mode, effort, settings, cmd ---

    #[test]
    fn the_full_combined_invocation_orders_every_piece_deterministically() {
        let s = LaunchSpec {
            output_style: "Concise".into(),
            thinking_budget: "0".into(),
            ..spec("opus", "auto", "high", "~/Code", "/wrap")
        };
        assert_eq!(
            build_launch_string(&s, "claude").unwrap(),
            "cd -- '~/Code' && MAX_THINKING_TOKENS=0 claude --model opus \
             --permission-mode auto --effort high --settings '{\"outputStyle\":\"Concise\"}' -- '/wrap'"
        );
    }
}
