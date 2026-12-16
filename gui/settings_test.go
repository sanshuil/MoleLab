package main

import "testing"

func TestVersionNewer(t *testing.T) {
	cases := []struct {
		latest, current string
		want            bool
	}{
		{"gui-v0.1.8", "0.1.7", true},
		{"gui-v0.1.7", "0.1.7", false},
		{"gui-v0.1.6", "0.1.7", false},
		{"gui-v0.2.0", "0.1.10", true},
		{"gui-v0.1.10", "0.1.9", true},
		{"gui-v1.0.0", "dev", true},
		{"gui-vbad", "0.1.0", false},
	}
	for _, c := range cases {
		if got := versionNewer(c.latest, c.current); got != c.want {
			t.Errorf("versionNewer(%q, %q) = %v, want %v", c.latest, c.current, got, c.want)
		}
	}
}

func TestLatestGUIReleaseSkipsDraftsAndOtherTags(t *testing.T) {
	list := []ghRelease{
		{TagName: "gui-v0.2.0", Draft: true},
		{TagName: "gui-v0.1.9", Prerelease: true},
		{TagName: "V1.80.0"},
		{TagName: "gui-v0.1.7"},
		{TagName: "gui-v0.1.10"},
		{TagName: "gui-v0.1.5"},
	}
	got, ok := latestGUIRelease(list)
	if !ok || got.TagName != "gui-v0.1.10" {
		t.Fatalf("latestGUIRelease = %q, %v; want gui-v0.1.10", got.TagName, ok)
	}
	if _, ok := latestGUIRelease([]ghRelease{{TagName: "V1.0.0"}}); ok {
		t.Fatal("a list without GUI releases must report none")
	}
}

func TestReleaseHighlightsKeepsOnlyTheUpdateList(t *testing.T) {
	body := "intro\r\n\r\n## 本次更新\r\n\r\n- 一\r\n- 二\r\n\r\n## 下载\r\n\r\n- zip\r\n"
	if got := releaseHighlights(body); got != "- 一\n- 二" {
		t.Fatalf("releaseHighlights = %q", got)
	}
}

func TestLatestMoleReleaseTakesOnlyPlainMacTags(t *testing.T) {
	list := []ghRelease{
		{TagName: "V1.80.0", Draft: true},
		{TagName: "V1.79.0", Prerelease: true},
		{TagName: "V1.90.0-windows"},
		{TagName: "V0.12.0-linux"},
		{TagName: "gui-v9.0.0"},
		{TagName: "V1.77.0"},
		{TagName: "V1.78.0"},
	}
	got, ok := latestMoleRelease(list)
	if !ok || got.TagName != "V1.78.0" {
		t.Fatalf("latestMoleRelease = %q, %v; want V1.78.0", got.TagName, ok)
	}
	if !versionNewer("V1.78.0", "1.77.0") || versionNewer("V1.77.0", "1.77.0") {
		t.Fatal("V-prefixed Mole tags must compare against the bundled VERSION")
	}
}
