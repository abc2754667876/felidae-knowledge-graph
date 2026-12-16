package config

import (
	"bufio"
	"errors"
	"fmt"
	"io"
	"os"
	"strings"
)

type envSource struct {
	fileEnv map[string]string
}

func (e envSource) get(key string) string {
	if val, ok := os.LookupEnv(key); ok {
		return val
	}
	return e.fileEnv[key]
}

func loadEnvValues() (map[string]string, error) {
	values := make(map[string]string)
	if custom := strings.TrimSpace(os.Getenv("ENV_FILE")); custom != "" {
		if err := loadEnvFile(custom, false, values); err != nil {
			return nil, err
		}
		return values, nil
	}

	for _, name := range []string{".env", ".env.local"} {
		if err := loadEnvFile(name, true, values); err != nil {
			return nil, err
		}
	}
	return values, nil
}

func loadEnvFile(path string, optional bool, dest map[string]string) error {
	f, err := os.Open(path)
	if err != nil {
		if optional && errors.Is(err, os.ErrNotExist) {
			return nil
		}
		return fmt.Errorf("open env file %s: %w", path, err)
	}
	defer f.Close()

	parsed, err := parseDotEnv(f, path)
	if err != nil {
		return err
	}
	for k, v := range parsed {
		dest[k] = v
	}
	return nil
}

func parseDotEnv(r io.Reader, filename string) (map[string]string, error) {
	values := make(map[string]string)
	scanner := bufio.NewScanner(r)
	scanner.Buffer(make([]byte, 0, 64*1024), 1024*1024)

	lineNum := 0
	for scanner.Scan() {
		lineNum++
		line := scanner.Text()
		if lineNum == 1 {
			line = strings.TrimPrefix(line, "\uFEFF")
		}

		trimmed := strings.TrimSpace(line)
		if trimmed == "" || strings.HasPrefix(trimmed, "#") {
			continue
		}

		if strings.HasPrefix(trimmed, "export") && len(trimmed) > len("export") && (trimmed[6] == ' ' || trimmed[6] == '\t') {
			trimmed = strings.TrimSpace(trimmed[6:])
		}

		eqIdx := strings.IndexByte(trimmed, '=')
		if eqIdx <= 0 {
			return nil, fmt.Errorf("%s:%d: invalid syntax (expected KEY=VALUE)", filename, lineNum)
		}

		key := strings.TrimSpace(trimmed[:eqIdx])
		if key == "" || strings.ContainsAny(key, " \t") {
			return nil, fmt.Errorf("%s:%d: invalid variable name", filename, lineNum)
		}

		val, err := parseDotEnvValue(trimmed[eqIdx+1:])
		if err != nil {
			return nil, fmt.Errorf("%s:%d: %w", filename, lineNum, err)
		}
		values[key] = val
	}

	if err := scanner.Err(); err != nil {
		return nil, fmt.Errorf("read env file %s: %w", filename, err)
	}
	return values, nil
}

func parseDotEnvValue(raw string) (string, error) {
	s := strings.TrimLeft(raw, " \t")
	if s == "" {
		return "", nil
	}

	switch s[0] {
	case '"':
		return parseDoubleQuoted(s)
	case '\'':
		return parseSingleQuoted(s)
	default:
		for i := 0; i < len(raw); i++ {
			if raw[i] == '#' && i > 0 && (raw[i-1] == ' ' || raw[i-1] == '\t') {
				raw = raw[:i]
				break
			}
		}
		return strings.TrimSpace(raw), nil
	}
}

func parseDoubleQuoted(s string) (string, error) {
	var b strings.Builder
	for i := 1; i < len(s); i++ {
		if s[i] == '\\' {
			if i+1 >= len(s) {
				return "", errors.New("unterminated double-quoted value")
			}
			i++
			switch s[i] {
			case 'n':
				b.WriteByte('\n')
			case 'r':
				b.WriteByte('\r')
			case 't':
				b.WriteByte('\t')
			case '"':
				b.WriteByte('"')
			case '\\':
				b.WriteByte('\\')
			default:
				b.WriteByte('\\')
				b.WriteByte(s[i])
			}
			continue
		}
		if s[i] == '"' {
			if err := validateQuoteTrailing(s[i+1:]); err != nil {
				return "", err
			}
			return b.String(), nil
		}
		b.WriteByte(s[i])
	}
	return "", errors.New("unterminated double-quoted value")
}

func parseSingleQuoted(s string) (string, error) {
	closeIdx := strings.IndexByte(s[1:], '\'')
	if closeIdx < 0 {
		return "", errors.New("unterminated single-quoted value")
	}
	val := s[1 : 1+closeIdx]
	if err := validateQuoteTrailing(s[1+closeIdx+1:]); err != nil {
		return "", err
	}
	return val, nil
}

func validateQuoteTrailing(trailing string) error {
	rest := strings.TrimSpace(trailing)
	if rest != "" && !strings.HasPrefix(rest, "#") {
		return errors.New("unexpected trailing characters after closing quote")
	}
	return nil
}
