package api

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestSpeciesImage(t *testing.T) {
	for _, tc := range []struct {
		path           string
		upstream, want int
	}{
		{"/api/v1/images/1006022/2.jpg", 200, 200},
		{"/api/v1/images/1006022/2.jpg", 404, 404},
		{"/api/v1/images/1006022/2.jpg", 503, 502},
		{"/api/v1/images/1006022/0.jpg", 0, 400},
		{"/api/v1/images/other/2.jpg", 0, 400},
		{"/api/v1/images/1006022/2.png", 0, 400},
		{"/api/v1/images/1006022/2.jpg?url=https://example.com", 0, 400},
	} {
		t.Run(tc.path+http.StatusText(tc.upstream), func(t *testing.T) {
			calls := 0
			client := &http.Client{Transport: audioTransport(func(r *http.Request) (*http.Response, error) {
				calls++
				if r.URL.String() != "https://felidae.oss-cn-beijing.aliyuncs.com/images/1006022/2.jpg" {
					t.Fatalf("unexpected upstream: %s", r.URL)
				}
				return &http.Response{StatusCode: tc.upstream, Body: io.NopCloser(strings.NewReader("photo"))}, nil
			})}
			mux := http.NewServeMux()
			mux.HandleFunc("GET /api/v1/images/{folder}/{filename}", speciesImage(client))
			w := httptest.NewRecorder()
			mux.ServeHTTP(w, httptest.NewRequest("GET", tc.path, nil))
			if w.Code != tc.want || (tc.upstream == 0 && calls != 0) {
				t.Fatalf("status %d, upstream calls %d", w.Code, calls)
			}
			if tc.want == 200 && (w.Body.String() != "photo" || w.Header().Get("Content-Type") != "image/jpeg" || w.Header().Get("Cache-Control") == "") {
				t.Fatalf("unexpected image response: %v", w)
			}
		})
	}
}
