package api

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestHealthAndReadiness(t *testing.T) {
	check := func(context.Context) error { return nil }
	router := NewRouter(check, time.Second)
	for _, tc := range []struct {
		path string
		code int
		body string
	}{
		{"/api/health", http.StatusOK, `"status":"ok"`},
		{"/api/ready", http.StatusOK, `"status":"ready"`},
		{"/api/missing", http.StatusNotFound, `"code":"not_found"`},
	} {
		recorder := httptest.NewRecorder()
		router.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, tc.path, nil))
		if recorder.Code != tc.code || !strings.Contains(recorder.Body.String(), tc.body) {
			t.Errorf("%s: status %d, body %s", tc.path, recorder.Code, recorder.Body.String())
		}
		if got := recorder.Header().Get("Content-Type"); got != "application/json; charset=utf-8" {
			t.Errorf("%s: content type %q", tc.path, got)
		}
	}
}

func TestReadyWhenDatabaseUnavailable(t *testing.T) {
	router := NewRouter(func(context.Context) error { return errors.New("connection refused") }, time.Second)
	recorder := httptest.NewRecorder()
	router.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/api/ready", nil))
	if recorder.Code != http.StatusServiceUnavailable || !strings.Contains(recorder.Body.String(), `"code":"database_unavailable"`) {
		t.Fatalf("status %d, body %s", recorder.Code, recorder.Body.String())
	}
	if strings.Contains(recorder.Body.String(), "connection refused") {
		t.Fatal("internal database error leaked to client")
	}
}

func TestWriteJSONEncodingError(t *testing.T) {
	recorder := httptest.NewRecorder()
	WriteJSON(recorder, http.StatusOK, make(chan int))
	if recorder.Code != http.StatusInternalServerError || !strings.Contains(recorder.Body.String(), `"code":"internal_error"`) {
		t.Fatalf("status %d, body %s", recorder.Code, recorder.Body.String())
	}
}

func TestWriteData(t *testing.T) {
	recorder := httptest.NewRecorder()
	WriteData(recorder, http.StatusOK, map[string]string{"id": "mdd:1005979"})
	if got := strings.TrimSpace(recorder.Body.String()); got != `{"data":{"id":"mdd:1005979"}}` {
		t.Fatalf("unexpected response: %s", got)
	}
}
