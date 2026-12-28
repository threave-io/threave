#!/usr/bin/env bash
# From a clean train after the production frontend build. No release or server.
set -eu
test -f web/dist/index.html
test -z "$(git status --porcelain -- web/src)"
root=$(mktemp -d "${TMPDIR:-/tmp}/threave-embed.XXXXXX")
trap 'rm -rf "$root"' EXIT
git archive HEAD | tar -xf - -C "$root"
cp -R web/dist "$root/web/"
cd "$root"
bun run build:stage
cat > internal/webassets/integration_test.go <<'GO'
package webassets
import (
  "bytes"
  "io/fs"
  "os"
  "testing"
)
func TestEmbeddedBuildMatches(t *testing.T) {
  dist,err:=Dist()
  if err!=nil { t.Fatal(err) }
  original:=os.DirFS("../../web/dist")
  n:=0
  err=fs.WalkDir(original,".",func(path string,entry fs.DirEntry,err error) error {
    if err!=nil || entry.IsDir(){return err}
    expected,err:=fs.ReadFile(original,path)
    if err!=nil{return err}
    actual,err:=fs.ReadFile(dist,path)
    if err!=nil{return err}
    if !bytes.Equal(expected,actual){t.Fatalf("asset mismatch %s",path)}
    n++
    return nil
  })
  if err!=nil || n<2 {t.Fatalf("%d files: %v",n,err)}
  t.Logf("Verified %d embedded files",n)
}
GO
go test -v ./internal/webassets
go build -o "$root/local-test" ./cmd/app
test -x "$root/local-test"
