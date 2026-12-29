# REST interface

All responses JSON; same-origin requests. Private routes require an HttpOnly session cookie. POST/PATCH/DELETE require matching Origin header. Browser code uses fetch.

| Method and path | Request | Success |
|---|---|---|
| GET /api/auth | Cookie | 200 {email} |
| POST /api/auth | {action:"signup" or "login",email,password} | 200 {email} or {confirmationRequired:true} |
| POST /api/auth | {action:"logout"} | 200 {ok:true}, cookie cleared |
| GET /api/workspace | Cookie | 200 {tickets:[...]} up to 200 ordered by updated_at |
| POST /api/workspace | {title,description,priority,status} | 201 {ticket} |
| PATCH /api/workspace?id=UUID | Full editable ticket object | 200 {ticket} |
| DELETE /api/workspace?id=UUID | Cookie | 200 {ok:true} |

Ticket title trimmed, 3–100 characters; description at most 1500; priority Low/Normal/High/Urgent, status Open/In progress/Resolved. Owner, ID, and creation time are controlled by the DB. Updated time assigned by the server on patch. No arbitrary column edits. Errors include 400 validation, 401 unauthenticated, 403 origin mismatch, 404 inaccessible or missing ID, 405 unsupported method, 413 request too large, 429 rate limit, 502 upstream error, and 503 environment missing. DELETE/UPDATE read back affected rows so a blocked operation cannot return false success.

## Request frequency

[API rate limits](RATE_LIMITS.md) apply before calls to Supabase. A local 429 includes Retry-After in seconds. A limiter outage returns 503 with Retry-After of 5 seconds. A provider 429 can omit that header. Logout still clears the local cookie when remote revocation is unavailable. Anonymous session checks return 401 without using a counter.

## Example
In browser console after signing in: 
```js
await fetch('/api/workspace', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({title:'Review mobile navigation',description:'Check keyboard focus',priority:'Normal',status:'Open'})})
```
