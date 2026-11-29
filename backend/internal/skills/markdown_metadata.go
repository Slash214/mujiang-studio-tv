package skills

import (
	"crypto/sha256"
	"encoding/hex"
	"github.com/goccy/go-yaml"
	"path"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"
)

const MaxPackageBytes = 200 << 20
const MaxNameRunes = 80
const MaxDescriptionRunes = 1024
const ScriptsPrefix = "scripts/"
const AltScriptsPrefix = "script/"

func Digest(data []byte) string {
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

func SafeFilePath(name string) bool {
	if name == "" || len(name) > 512 || !utf8.ValidString(name) || path.Clean(name) != name || strings.HasPrefix(name, "/") || strings.ContainsAny(name, "\\:\x00") {
		return false
	}
	for _, part := range strings.Split(name, "/") {
		if part == "." || part == ".." || part == "" || strings.HasPrefix(part, ".") || part == "__MACOSX" {
			return false
		}
		if strings.TrimRight(part, " .") != part || strings.ContainsAny(part, "<>\"|?*\r\n") {
			return false
		}
		device := strings.ToUpper(strings.SplitN(part, ".", 2)[0])
		if device == "CON" || device == "PRN" || device == "AUX" || device == "NUL" || (len(device) == 4 && (strings.HasPrefix(device, "COM") || strings.HasPrefix(device, "LPT")) && device[3] >= '1' && device[3] <= '9') {
			return false
		}
	}
	return true
}

type SkillMarkdownMetadata struct {
	Name                 string
	TechnicalName        string
	Description          string
	Version              string
	MalformedFrontmatter bool
}

func ParseSkillMarkdown(data []byte) SkillMarkdownMetadata {
	text := strings.ReplaceAll(string(data), "\r\n", "\n")
	lines := strings.Split(text, "\n")
	metadata := SkillMarkdownMetadata{}
	bodyStart := 0
	if len(lines) > 0 && strings.TrimSpace(lines[0]) == "---" {
		closed := false
		for index := 1; index < len(lines); index++ {
			if strings.TrimSpace(lines[index]) == "---" {
				bodyStart = index + 1
				closed = true
				parseFrontmatterBlock(lines[1:index], &metadata)
				break
			}
		}
		if !closed {
			metadata.MalformedFrontmatter = true
		}
	}
	body := lines[bodyStart:]
	metadata.TechnicalName, metadata.Name = strings.TrimSpace(metadata.Name), displaySkillName(strings.TrimSpace(metadata.Name), body)
	if metadata.Name == "" {
		metadata.Name = firstMarkdownTitle(body)
	}
	if metadata.Description == "" {
		paragraph := make([]string, 0, 4)
		for _, line := range body {
			trimmed := strings.TrimSpace(line)
			if trimmed == "" {
				if len(paragraph) > 0 {
					break
				}
				continue
			}
			if strings.HasPrefix(trimmed, "#") || strings.HasPrefix(trimmed, "```") {
				continue
			}
			paragraph = append(paragraph, trimmed)
		}
		metadata.Description = fitSkillRunes(strings.Join(paragraph, " "), MaxDescriptionRunes)
	}
	metadata.Name = strings.TrimSpace(metadata.Name)
	metadata.Description = strings.TrimSpace(metadata.Description)
	metadata.Version = strings.TrimSpace(metadata.Version)
	return metadata
}

func parseFrontmatterBlock(frontLines []string, metadata *SkillMarkdownMetadata) {
	var parsed struct {
		Name        string `yaml:"name"`
		Description string `yaml:"description"`
		Version     string `yaml:"version"`
		Metadata    struct {
			Version string `yaml:"version"`
		} `yaml:"metadata"`
	}
	rawFront := strings.Join(frontLines, "\n")
	if err := yaml.Unmarshal([]byte(rawFront), &parsed); err == nil {
		metadata.Name = strings.TrimSpace(parsed.Name)
		metadata.Description = strings.TrimSpace(parsed.Description)
		metadata.Version = strings.TrimSpace(parsed.Version)
		if metadata.Version == "" {
			metadata.Version = strings.TrimSpace(parsed.Metadata.Version)
		}
	}
	metadataIndent := -1
	for _, line := range frontLines {
		trimmed := strings.TrimSpace(line)
		indent := len(line) - len(strings.TrimLeft(line, " \t"))
		if indent == 0 {
			metadataIndent = -1
		}
		key, value, ok := strings.Cut(trimmed, ":")
		if !ok {
			continue
		}
		key = strings.TrimSpace(key)
		value = yamlScalarValue(value)
		if value == "" {
			if indent == 0 && key == "metadata" {
				metadataIndent = indent
			}
			continue
		}
		switch {
		case indent == 0 && key == "name" && metadata.Name == "":
			metadata.Name = value
		case indent == 0 && key == "description" && metadata.Description == "":
			metadata.Description = value
		case indent == 0 && key == "version" && metadata.Version == "":
			metadata.Version = value
		case indent == 0 && key == "metadata":
			metadataIndent = indent
		case metadataIndent >= 0 && indent > metadataIndent && key == "version" && metadata.Version == "":
			metadata.Version = value
		}
	}
}

func fitSkillRunes(value string, limit int) string {
	runes := []rune(value)
	if len(runes) <= limit {
		return value
	}
	return strings.TrimSpace(string(runes[:limit-1])) + "…"
}

func isTechnicalSkillName(name string) bool {
	if name == "" {
		return false
	}
	for _, r := range name {
		if !(r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || r == '-' || r == '_' || r == '.') {
			return false
		}
	}
	return true
}

func displaySkillName(name string, body []string) string {
	if !isTechnicalSkillName(name) {
		return name
	}
	title := firstMarkdownTitle(body)
	if strings.ContainsFunc(title, func(r rune) bool { return unicode.Is(unicode.Han, r) }) && utf8.RuneCountInString(title) <= MaxNameRunes {
		return title
	}
	return name
}

func firstMarkdownTitle(body []string) string {
	fenceChar, fenceLen := byte(0), 0
	for _, line := range body {
		content := strings.TrimLeft(line, " ")
		indented := len(line)-len(content) >= 4 || strings.HasPrefix(content, "\t")
		trimmed := strings.TrimSpace(line)
		if char, n := codeFence(trimmed); n > 0 && !indented {
			if fenceLen == 0 {
				fenceChar, fenceLen = char, n
			} else if char == fenceChar && n >= fenceLen && strings.Trim(trimmed, string(char)) == "" {
				fenceLen = 0
			}
			continue
		}
		if fenceLen > 0 || indented || !strings.HasPrefix(trimmed, "# ") {
			continue
		}
		title := strings.TrimSpace(strings.TrimPrefix(trimmed, "# "))
		if closed := strings.TrimRight(title, "#"); closed == "" || strings.TrimRight(closed, " \t") != closed {
			title = strings.TrimSpace(closed)
		}
		return title
	}
	return ""
}

func codeFence(line string) (byte, int) {
	if len(line) < 3 || line[0] != '`' && line[0] != '~' {
		return 0, 0
	}
	n := len(line) - len(strings.TrimLeft(line, string(line[0])))
	if n < 3 {
		return 0, 0
	}
	return line[0], n
}

func yamlScalarValue(value string) string {
	value = strings.TrimSpace(value)
	switch value {
	case ">", "|", ">-", "|-", ">+", "|+":
		return ""
	}
	if len(value) >= 2 && value[0] == '"' {
		if decoded, err := strconv.Unquote(value); err == nil {
			return strings.TrimSpace(decoded)
		}
	}
	if len(value) >= 2 && value[0] == '\'' && value[len(value)-1] == '\'' {
		return strings.TrimSpace(value[1 : len(value)-1])
	}
	return value
}

func SkillName(metadata SkillMarkdownMetadata) string {
	if metadata.TechnicalName != "" {
		return metadata.TechnicalName
	}
	return metadata.Name
}
