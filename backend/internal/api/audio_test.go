package api

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

type audioTransport func(*http.Request) (*http.Response, error)

func (f audioTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestBackgroundMusic(t *testing.T) {
	for _, status := range []int{http.StatusOK, http.StatusNotFound} {
		t.Run(http.StatusText(status), func(t *testing.T) {
			client := &http.Client{Transport: audioTransport(func(r *http.Request) (*http.Response, error) {
				if r.URL.String() != backgroundMusicURL {
					t.Fatalf("unexpected upstream: %s", r.URL)
				}
				return &http.Response{StatusCode: status, Body: io.NopCloser(strings.NewReader("music"))}, nil
			})}
			w := httptest.NewRecorder()
			backgroundMusic(client)(w, httptest.NewRequest("GET", "/api/v1/audio/bgm?url=https://example.com", nil))
			if status == http.StatusOK {
				if w.Code != http.StatusOK || w.Body.String() != "music" || w.Header().Get("Content-Type") != "audio/mpeg" {
					t.Fatalf("unexpected audio response: %v", w)
				}
			} else if w.Code != http.StatusBadGateway {
				t.Fatalf("unexpected failure status: %d", w.Code)
			}
		})
	}
}
