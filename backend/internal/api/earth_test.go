package api

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

type earthDeadlineRecorder struct {
	*httptest.ResponseRecorder
	deadline time.Time
}

func (w *earthDeadlineRecorder) SetWriteDeadline(deadline time.Time) error {
	w.deadline = deadline
	return nil
}

func TestEarthImage(t *testing.T) {
	for _, tc := range []struct {
		method, path   string
		upstream, want int
	}{
		{"GET", "/api/v1/earth/4k_marble.jpg", 200, 200},
		{"GET", "/api/v1/earth/22k_marble.jpg", 200, 200},
		{"HEAD", "/api/v1/earth/22k_marble.jpg", 200, 200},
		{"GET", "/api/v1/earth/4k_marble.jpg", 404, 404},
		{"GET", "/api/v1/earth/22k_marble.jpg", 503, 502},
		{"GET", "/api/v1/earth/other.jpg", 0, 400},
		{"GET", "/api/v1/earth/4k_marble.jpg?url=https://example.com", 0, 400},
		{"GET", "/api/v1/earth/22k_marble.png", 0, 400},
		{"POST", "/api/v1/earth/4k_marble.jpg", 0, 405},
	} {
		t.Run(tc.method+tc.path+http.StatusText(tc.upstream), func(t *testing.T) {
			calls := 0
			client := &http.Client{Transport: audioTransport(func(r *http.Request) (*http.Response, error) {
				calls++
				if r.URL.String() != "https://felidae.oss-cn-beijing.aliyuncs.com/earth/"+strings.TrimPrefix(tc.path, "/api/v1/earth/") || r.Method != tc.method {
					t.Fatalf("unexpected upstream: %s %s", r.Method, r.URL)
				}
				return &http.Response{StatusCode: tc.upstream, Header: http.Header{"Content-Length": []string{"5"}}, Body: io.NopCloser(strings.NewReader("earth"))}, nil
			})}
			mux := http.NewServeMux()
			mux.HandleFunc("GET /api/v1/earth/{filename}", earthImage(client))
			w := &earthDeadlineRecorder{ResponseRecorder: httptest.NewRecorder()}
			mux.ServeHTTP(w, httptest.NewRequest(tc.method, tc.path, nil))
			if w.Code != tc.want || (tc.upstream == 0 && calls != 0) {
				t.Fatalf("status %d, upstream calls %d", w.Code, calls)
			}
			if tc.upstream != 0 && time.Until(w.deadline) < time.Minute {
				t.Fatal("streaming route did not extend the server write deadline")
			}
			if tc.want == 200 {
				if w.Header().Get("Content-Type") != "image/jpeg" || w.Header().Get("Cache-Control") == "" || w.Header().Get("Content-Length") != "5" {
					t.Fatalf("unexpected headers: %v", w.Header())
				}
				if tc.method == "HEAD" && w.Body.Len() != 0 || tc.method == "GET" && w.Body.String() != "earth" {
					t.Fatalf("unexpected body: %q", w.Body.String())
				}
			}
		})
	}
}
