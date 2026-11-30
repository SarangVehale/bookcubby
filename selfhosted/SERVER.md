# Setting up a server to sync with

The app does not come with a server. It syncs through **WebDAV** (or
S3-compatible storage) that you run or rent. Enter the address, user name and
password under **Settings > Integrations > WebDAV**.

## What has been tested

| Server | Status with this app |
|---|---|
| Apache `mod_dav` (below) | Tested: upload, download, progress, offline catch-up, deletion between two Android phones |
| Nextcloud, ownCloud, NAS WebDAV services | Not tested with this app yet |
| S3-compatible storage | Not tested with this app yet |
| `rclone serve webdav` | **Not recommended.** In one test (November 2026), reads made while a file was being replaced succeeded but returned wrong content |

Reports about other servers are welcome.

## Already have Nextcloud?

Use an app password, and an address of this form:

    https://cloud.example.com/remote.php/dav/files/USERNAME/

## Apache on a Linux machine

Apache writes uploads to a temporary file and then renames it, so another
device reads either the whole old file or the whole new one.

1. Install Apache (`apache` on Arch, `apache2` on Debian and Ubuntu).
2. Enable the `dav`, `dav_fs`, `auth_basic` and `authn_file` modules.
3. Create a data folder and a lock folder that only Apache's user can write to.
4. Create the login yourself: `htpasswd -c /etc/dav.htpasswd yourname`. Use a
   long password that you use nowhere else.
5. Add this to a virtual host, with your own paths:

   ```apache
   DavLockDB /var/cache/dav/DavLock
   DocumentRoot /srv/dav
   LimitRequestBody 0

   <Directory /srv/dav>
       Dav On
       Options None
       AllowOverride None
       AuthType Basic
       AuthName "library"
       AuthUserFile /etc/dav.htpasswd
       Require valid-user
   </Directory>
   ```

`LimitRequestBody 0` allows large books.

## Reaching it from your phone

**Use HTTPS.** The password is sent with every request, so plain `http://` lets
anyone on the path read it and your books. Two common ways:

- **A private network such as Tailscale or WireGuard.** The server is not
  exposed to the internet. With Tailscale, `tailscale serve` can give a server
  listening on `127.0.0.1` an HTTPS address that only your own devices reach.
  The phone must be connected to the network for sync to work.
- **A public domain with a TLS certificate**, for example behind a reverse
  proxy. This exposes a login page to the internet: keep the server updated,
  use a strong password, and limit repeated sign-in attempts.

## Check it

Opening the address without a login must be refused (status `401`):

    curl -s -o /dev/null -w '%{http_code}\n' https://your-server/

## Back it up

Sync is not a backup: a deletion on one device reaches the others. Back up the
data folder.
