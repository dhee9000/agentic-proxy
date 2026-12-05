package clickhouse

import (
	"strings"
	"sync"
	"time"

	"github.com/router-for-me/CLIProxyAPI/v8/internal/interfaces"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/logging"
)

// RequestLogger turns the middleware's request/response capture into rows.
type RequestLogger struct {
	settings Settings
	joiner   *Joiner
}

// NewRequestLogger builds the adapter.
func NewRequestLogger(settings Settings, joiner *Joiner) *RequestLogger {
	return &RequestLogger{settings: settings, joiner: joiner}
}

// IsEnabled implements logging.RequestLogger. Returning true makes the
// middleware capture bodies.
func (l *RequestLogger) IsEnabled() bool { return l != nil && l.settings.Enabled }

func (l *RequestLogger) newRow(url, method string, requestHeaders map[string][]string, body []byte, requestID string, requestTimestamp time.Time) *Row {
	userAgent := firstHeader(requestHeaders, "User-Agent")
	row := &Row{
		TS:             formatTS(requestTimestamp),
		RequestID:      requestID,
		Method:         method,
		Path:           url,
		Client:         classifyClient(userAgent),
		ClientIP:       firstHeader(requestHeaders, "X-Forwarded-For", "X-Real-Ip", "Cf-Connecting-Ip"),
		UserAgent:      userAgent,
		SessionID:      firstHeader(requestHeaders, "X-Claude-Code-Session-Id", "Session-Id", "X-Session-Id", "X-Session-Affinity"),
		APIKeyHash:     hashAPIKey(bearerFromHeaders(requestHeaders)),
		RequestHeaders: headersJSON(requestHeaders),
		Transport:      "http",
		requestedAt:    requestTimestamp,
	}
	if l.settings.Bodies {
		row.RequestBody = truncateBody(body, l.settings.MaxBodyBytes)
	}
	return row
}

func bearerFromHeaders(headers map[string][]string) string {
	auth := firstHeader(headers, "Authorization", "X-Api-Key", "X-Goog-Api-Key")
	return strings.TrimSpace(strings.TrimPrefix(auth, "Bearer "))
}

func (l *RequestLogger) finishRow(row *Row, statusCode int, responseHeaders map[string][]string, response, websocketTimeline, apiRequest, apiResponse, apiWebsocketTimeline []byte, apiResponseErrors []*interfaces.ErrorMessage, apiResponseTimestamp time.Time) {
	row.Status = statusCode
	row.ResponseHeaders = headersJSON(responseHeaders)
	if len(websocketTimeline) > 0 || len(apiWebsocketTimeline) > 0 {
		row.Transport = "ws"
	}
	if l.settings.Bodies {
		if len(websocketTimeline) > 0 {
			row.ResponseBody = truncateBody(websocketTimeline, l.settings.MaxBodyBytes)
		} else {
			row.ResponseBody = truncateBody(response, l.settings.MaxBodyBytes)
		}
		row.UpstreamRequest = truncateBody(apiRequest, l.settings.MaxBodyBytes)
		if len(apiWebsocketTimeline) > 0 {
			row.UpstreamResponse = truncateBody(apiWebsocketTimeline, l.settings.MaxBodyBytes)
		} else {
			row.UpstreamResponse = truncateBody(apiResponse, l.settings.MaxBodyBytes)
		}
	}
	for _, apiErr := range apiResponseErrors {
		if apiErr == nil {
			continue
		}
		row.Failed = 1
		if row.UpstreamStatus == 0 {
			row.UpstreamStatus = apiErr.StatusCode
		}
		if row.Error == "" && apiErr.Error != nil {
			row.Error = truncateBody([]byte(apiErr.Error.Error()), 2048)
		}
	}
	if statusCode >= 400 {
		row.Failed = 1
	}
	if !apiResponseTimestamp.IsZero() && !row.requestedAt.IsZero() && apiResponseTimestamp.After(row.requestedAt) {
		row.LatencyMS = apiResponseTimestamp.Sub(row.requestedAt).Milliseconds()
	}
	if row.QuotaSignals == "" {
		row.QuotaSignals = quotaSignalsJSON(responseHeaders)
	}
}

// LogRequest implements logging.RequestLogger.
func (l *RequestLogger) LogRequest(url, method string, requestHeaders map[string][]string, body []byte, statusCode int, responseHeaders map[string][]string, response, websocketTimeline, apiRequest, apiResponse, apiWebsocketTimeline []byte, apiResponseErrors []*interfaces.ErrorMessage, requestID string, requestTimestamp, apiResponseTimestamp time.Time) error {
	if !l.IsEnabled() {
		return nil
	}
	row := l.newRow(url, method, requestHeaders, body, requestID, requestTimestamp)
	l.finishRow(row, statusCode, responseHeaders, response, websocketTimeline, apiRequest, apiResponse, apiWebsocketTimeline, apiResponseErrors, apiResponseTimestamp)
	l.joiner.AddRow(row)
	return nil
}

// LogStreamingRequest implements logging.RequestLogger.
func (l *RequestLogger) LogStreamingRequest(url, method string, headers map[string][]string, body []byte, requestID string) (logging.StreamingLogWriter, error) {
	if !l.IsEnabled() {
		return &logging.NoOpStreamingLogWriter{}, nil
	}
	row := l.newRow(url, method, headers, body, requestID, time.Now())
	row.Transport = "stream"
	return &streamWriter{logger: l, row: row, limit: l.settings.MaxBodyBytes}, nil
}

// streamWriter accumulates a streamed response into a row.
type streamWriter struct {
	logger     *RequestLogger
	row        *Row
	mu         sync.Mutex
	chunks     []byte
	limit      int
	truncated  int
	status     int
	headers    map[string][]string
	apiReq     []byte
	apiResp    []byte
	apiWS      []byte
	errors     []*interfaces.ErrorMessage
	firstChunk time.Time
	closed     bool
}

func (w *streamWriter) WriteChunkAsync(chunk []byte) {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.closed {
		return
	}
	if w.firstChunk.IsZero() {
		w.firstChunk = time.Now()
	}
	if !w.logger.settings.Bodies {
		return
	}
	room := w.limit - len(w.chunks)
	if w.limit > 0 && room <= 0 {
		w.truncated += len(chunk)
		return
	}
	if w.limit > 0 && len(chunk) > room {
		w.truncated += len(chunk) - room
		chunk = chunk[:room]
	}
	w.chunks = append(w.chunks, chunk...)
}

func (w *streamWriter) WriteStatus(status int, headers map[string][]string) error {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.status = status
	w.headers = headers
	return nil
}

func (w *streamWriter) WriteAPIRequest(apiRequest []byte) error {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.apiReq = append([]byte(nil), apiRequest...)
	return nil
}

func (w *streamWriter) WriteAPIResponse(apiResponse []byte) error {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.apiResp = append([]byte(nil), apiResponse...)
	return nil
}

func (w *streamWriter) WriteAPIWebsocketTimeline(timeline []byte) error {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.apiWS = append([]byte(nil), timeline...)
	return nil
}

func (w *streamWriter) WriteAPIResponseErrors(errors []*interfaces.ErrorMessage) error {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.errors = append(w.errors, errors...)
	return nil
}

func (w *streamWriter) SetFirstChunkTimestamp(timestamp time.Time) {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.firstChunk = timestamp
}

func (w *streamWriter) Close() error {
	w.mu.Lock()
	if w.closed {
		w.mu.Unlock()
		return nil
	}
	w.closed = true
	body := w.chunks
	if w.truncated > 0 {
		body = append(body, []byte("\n...[truncated "+itoa(w.truncated)+" bytes]")...)
	}
	row := w.row
	now := time.Now()
	w.logger.finishRow(row, w.status, w.headers, body, nil, w.apiReq, w.apiResp, w.apiWS, w.errors, now)
	if !w.firstChunk.IsZero() && w.firstChunk.After(row.requestedAt) {
		row.TTFTMS = w.firstChunk.Sub(row.requestedAt).Milliseconds()
	}
	w.mu.Unlock()
	w.logger.joiner.AddRow(row)
	return nil
}

// Composite fans out to the stock file logger and the ClickHouse logger while
// preserving the file logger's extended capabilities (error-only logs, file
// backed bodies, hot-reload toggles).
type Composite struct {
	file logging.RequestLogger
	ch   *RequestLogger
}

// NewComposite wraps the file logger with the ClickHouse adapter.
func NewComposite(file logging.RequestLogger, ch *RequestLogger) *Composite {
	return &Composite{file: file, ch: ch}
}

// IsEnabled is true when either sink wants full capture.
func (c *Composite) IsEnabled() bool {
	return (c.file != nil && c.file.IsEnabled()) || c.ch.IsEnabled()
}

// SetEnabled forwards the request-log toggle to the file logger.
func (c *Composite) SetEnabled(enabled bool) {
	if toggler, ok := c.file.(interface{ SetEnabled(bool) }); ok {
		toggler.SetEnabled(enabled)
	}
}

// SetHomeEnabled forwards to the file logger.
func (c *Composite) SetHomeEnabled(enabled bool) {
	if setter, ok := c.file.(interface{ SetHomeEnabled(bool) }); ok {
		setter.SetHomeEnabled(enabled)
	}
}

// SetClickHouseEnabled toggles the ClickHouse side (config reload).
func (c *Composite) SetClickHouseEnabled(enabled bool) {
	if c.ch != nil {
		c.ch.settings.Enabled = enabled
	}
}

func mergeSource(data []byte, source *logging.FileBodySource) []byte {
	if len(data) > 0 || source == nil || !source.HasPayload() {
		return data
	}
	merged, errBytes := source.Bytes()
	if errBytes != nil {
		return data
	}
	return merged
}

// LogRequestWithOptionsAndAllSources is the richest middleware entry point. The
// ClickHouse row is built first because the file logger cleans up the sources.
func (c *Composite) LogRequestWithOptionsAndAllSources(url, method string, requestHeaders map[string][]string, body []byte, statusCode int, responseHeaders map[string][]string, response, websocketTimeline []byte, websocketTimelineSource *logging.FileBodySource, apiRequest []byte, apiRequestSource *logging.FileBodySource, apiResponse []byte, apiResponseSource *logging.FileBodySource, apiWebsocketTimeline []byte, apiWebsocketTimelineSource *logging.FileBodySource, apiResponseErrors []*interfaces.ErrorMessage, force bool, requestID string, requestTimestamp, apiResponseTimestamp time.Time) error {
	if c.ch.IsEnabled() {
		_ = c.ch.LogRequest(url, method, requestHeaders, body, statusCode, responseHeaders, response,
			mergeSource(websocketTimeline, websocketTimelineSource), mergeSource(apiRequest, apiRequestSource),
			mergeSource(apiResponse, apiResponseSource), mergeSource(apiWebsocketTimeline, apiWebsocketTimelineSource),
			apiResponseErrors, requestID, requestTimestamp, apiResponseTimestamp)
	}
	if c.file == nil {
		cleanupSources(websocketTimelineSource, apiRequestSource, apiResponseSource, apiWebsocketTimelineSource)
		return nil
	}
	if all, ok := c.file.(interface {
		LogRequestWithOptionsAndAllSources(string, string, map[string][]string, []byte, int, map[string][]string, []byte, []byte, *logging.FileBodySource, []byte, *logging.FileBodySource, []byte, *logging.FileBodySource, []byte, *logging.FileBodySource, []*interfaces.ErrorMessage, bool, string, time.Time, time.Time) error
	}); ok {
		return all.LogRequestWithOptionsAndAllSources(url, method, requestHeaders, body, statusCode, responseHeaders, response, websocketTimeline, websocketTimelineSource, apiRequest, apiRequestSource, apiResponse, apiResponseSource, apiWebsocketTimeline, apiWebsocketTimelineSource, apiResponseErrors, force, requestID, requestTimestamp, apiResponseTimestamp)
	}
	merged := []struct {
		dst *[]byte
		src *logging.FileBodySource
	}{{&websocketTimeline, websocketTimelineSource}, {&apiRequest, apiRequestSource}, {&apiResponse, apiResponseSource}, {&apiWebsocketTimeline, apiWebsocketTimelineSource}}
	for _, m := range merged {
		*m.dst = mergeSource(*m.dst, m.src)
	}
	cleanupSources(websocketTimelineSource, apiRequestSource, apiResponseSource, apiWebsocketTimelineSource)
	if withOptions, ok := c.file.(interface {
		LogRequestWithOptions(string, string, map[string][]string, []byte, int, map[string][]string, []byte, []byte, []byte, []byte, []byte, []*interfaces.ErrorMessage, bool, string, time.Time, time.Time) error
	}); ok {
		return withOptions.LogRequestWithOptions(url, method, requestHeaders, body, statusCode, responseHeaders, response, websocketTimeline, apiRequest, apiResponse, apiWebsocketTimeline, apiResponseErrors, force, requestID, requestTimestamp, apiResponseTimestamp)
	}
	return c.file.LogRequest(url, method, requestHeaders, body, statusCode, responseHeaders, response, websocketTimeline, apiRequest, apiResponse, apiWebsocketTimeline, apiResponseErrors, requestID, requestTimestamp, apiResponseTimestamp)
}

func cleanupSources(sources ...*logging.FileBodySource) {
	for _, source := range sources {
		if source != nil {
			_ = source.Cleanup()
		}
	}
}

// LogRequest implements logging.RequestLogger.
func (c *Composite) LogRequest(url, method string, requestHeaders map[string][]string, body []byte, statusCode int, responseHeaders map[string][]string, response, websocketTimeline, apiRequest, apiResponse, apiWebsocketTimeline []byte, apiResponseErrors []*interfaces.ErrorMessage, requestID string, requestTimestamp, apiResponseTimestamp time.Time) error {
	if c.ch.IsEnabled() {
		_ = c.ch.LogRequest(url, method, requestHeaders, body, statusCode, responseHeaders, response, websocketTimeline, apiRequest, apiResponse, apiWebsocketTimeline, apiResponseErrors, requestID, requestTimestamp, apiResponseTimestamp)
	}
	if c.file == nil {
		return nil
	}
	return c.file.LogRequest(url, method, requestHeaders, body, statusCode, responseHeaders, response, websocketTimeline, apiRequest, apiResponse, apiWebsocketTimeline, apiResponseErrors, requestID, requestTimestamp, apiResponseTimestamp)
}

// LogStreamingRequest implements logging.RequestLogger.
func (c *Composite) LogStreamingRequest(url, method string, headers map[string][]string, body []byte, requestID string) (logging.StreamingLogWriter, error) {
	var writers []logging.StreamingLogWriter
	if c.ch.IsEnabled() {
		w, _ := c.ch.LogStreamingRequest(url, method, headers, body, requestID)
		writers = append(writers, w)
	}
	if c.file != nil && c.file.IsEnabled() {
		w, errFile := c.file.LogStreamingRequest(url, method, headers, body, requestID)
		if errFile != nil {
			return nil, errFile
		}
		writers = append(writers, w)
	}
	if len(writers) == 0 {
		return &logging.NoOpStreamingLogWriter{}, nil
	}
	return &multiStreamWriter{writers: writers}, nil
}

type multiStreamWriter struct {
	writers []logging.StreamingLogWriter
}

func (m *multiStreamWriter) WriteChunkAsync(chunk []byte) {
	for _, w := range m.writers {
		w.WriteChunkAsync(chunk)
	}
}

func (m *multiStreamWriter) each(fn func(logging.StreamingLogWriter) error) error {
	var first error
	for _, w := range m.writers {
		if err := fn(w); err != nil && first == nil {
			first = err
		}
	}
	return first
}

func (m *multiStreamWriter) WriteStatus(status int, headers map[string][]string) error {
	return m.each(func(w logging.StreamingLogWriter) error { return w.WriteStatus(status, headers) })
}

func (m *multiStreamWriter) WriteAPIRequest(apiRequest []byte) error {
	return m.each(func(w logging.StreamingLogWriter) error { return w.WriteAPIRequest(apiRequest) })
}

func (m *multiStreamWriter) WriteAPIResponse(apiResponse []byte) error {
	return m.each(func(w logging.StreamingLogWriter) error { return w.WriteAPIResponse(apiResponse) })
}

func (m *multiStreamWriter) WriteAPIWebsocketTimeline(timeline []byte) error {
	return m.each(func(w logging.StreamingLogWriter) error { return w.WriteAPIWebsocketTimeline(timeline) })
}

func (m *multiStreamWriter) WriteAPIResponseErrors(errors []*interfaces.ErrorMessage) error {
	return m.each(func(w logging.StreamingLogWriter) error { return w.WriteAPIResponseErrors(errors) })
}

func (m *multiStreamWriter) SetFirstChunkTimestamp(timestamp time.Time) {
	for _, w := range m.writers {
		w.SetFirstChunkTimestamp(timestamp)
	}
}

func (m *multiStreamWriter) Close() error {
	return m.each(func(w logging.StreamingLogWriter) error { return w.Close() })
}
