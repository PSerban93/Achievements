#pragma once
#include <gio/gio.h>
#include <gio/gunixfdlist.h>
#include <sys/stat.h>
#include <unistd.h>
#include <fstream>
#include <string>
#include <stdexcept>
#include <chrono>

// The helper asks the compositor for a screen stream, including when Electron
// itself runs through XWayland. A portal refusal is never an X11 fallback.
class Portal {
  GDBusConnection *bus = nullptr;
  std::string session, stateFile;
  int remote = -1;
  struct Reply { bool done = false; unsigned code = 2; GVariant *value = nullptr; };
  static void response(GDBusConnection *, const gchar *, const gchar *, const gchar *, const gchar *, GVariant *v, gpointer ptr) {
    auto &reply = *static_cast<Reply *>(ptr);
    if (reply.done) return;
    g_variant_get(v, "(u@a{sv})", &reply.code, &reply.value); reply.done = true;
  }
  GVariant *request(const char *method, GVariant *args, const std::string &token) {
    const char *unique = g_dbus_connection_get_unique_name(bus);
    std::string sender = unique + 1;
    for (char &c : sender) if (c == '.') c = '_';
    const std::string object = "/org/freedesktop/portal/desktop/request/" + sender + "/" + token;
    Reply reply;
    const guint id = g_dbus_connection_signal_subscribe(bus, "org.freedesktop.portal.Desktop", "org.freedesktop.portal.Request", "Response", object.c_str(), nullptr, G_DBUS_SIGNAL_FLAGS_NONE, response, &reply, nullptr);
    GError *error = nullptr;
    GVariant *result = g_dbus_connection_call_sync(bus, "org.freedesktop.portal.Desktop", "/org/freedesktop/portal/desktop", "org.freedesktop.portal.ScreenCast", method, args, G_VARIANT_TYPE("(o)"), G_DBUS_CALL_FLAGS_NONE, 5000, nullptr, &error);
    if (!result) { g_dbus_connection_signal_unsubscribe(bus, id); std::string text = error ? error->message : "Portal request failed"; g_clear_error(&error); throw std::runtime_error(text); }
    g_variant_unref(result);
    const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(55);
    while (!reply.done && std::chrono::steady_clock::now() < deadline) { while (g_main_context_iteration(nullptr, FALSE)) {} g_usleep(10000); }
    g_dbus_connection_signal_unsubscribe(bus, id);
    if (!reply.done || reply.code != 0) { if (reply.value) g_variant_unref(reply.value); throw std::runtime_error(reply.done ? "capture-permission-denied" : "capture-permission-timeout"); }
    return reply.value;
  }
  static std::string token() { static unsigned n = 0; return "achievements_" + std::to_string(getpid()) + "_" + std::to_string(++n); }
  static GVariantBuilder options(const std::string &name) {
    GVariantBuilder b; g_variant_builder_init(&b, G_VARIANT_TYPE_VARDICT);
    g_variant_builder_add(&b, "{sv}", "handle_token", g_variant_new_string(name.c_str())); return b;
  }
public:
  unsigned node = 0;
  std::string serial;
  int x = 0, y = 0, width = 0, height = 0;
  bool positioned = false;
  explicit Portal(std::string state) : stateFile(std::move(state)) {}
  void forgetSelection() const {
    // Start returns a replacement restore token before capture validation.
    // If that selection is rejected, don't restore it on every setup retry.
    // Remove only our private regular token file, never a symlink or directory.
    struct stat info{};
    if (lstat(stateFile.c_str(), &info) == 0 && S_ISREG(info.st_mode) && info.st_uid == getuid() && !(info.st_mode & 0077) && info.st_nlink == 1 && info.st_size < 4096) {
      unlink(stateFile.c_str());
    }
  }
  int open() {
    GError *error = nullptr; bus = g_bus_get_sync(G_BUS_TYPE_SESSION, nullptr, &error);
    if (!bus) { std::string text = error ? error->message : "Session D-Bus unavailable"; g_clear_error(&error); throw std::runtime_error(text); }
    auto name = token(), sessionToken = token(); auto b = options(name);
    g_variant_builder_add(&b, "{sv}", "session_handle_token", g_variant_new_string(sessionToken.c_str()));
    GVariant *r = request("CreateSession", g_variant_new("(a{sv})", &b), name);
    const char *handle = nullptr;
    if (!g_variant_lookup(r, "session_handle", "&s", &handle)) { g_variant_unref(r); throw std::runtime_error("Invalid portal session"); }
    session = handle; g_variant_unref(r);
    name = token(); b = options(name);
    g_variant_builder_add(&b, "{sv}", "types", g_variant_new_uint32(1)); // full monitor, not a game-only window
    g_variant_builder_add(&b, "{sv}", "multiple", g_variant_new_boolean(FALSE));
    g_variant_builder_add(&b, "{sv}", "cursor_mode", g_variant_new_uint32(1));
    // Version 4 adds persistence. Older portals must still be usable.
    GVariant *versionReply = g_dbus_connection_call_sync(bus, "org.freedesktop.portal.Desktop", "/org/freedesktop/portal/desktop", "org.freedesktop.DBus.Properties", "Get", g_variant_new("(ss)", "org.freedesktop.portal.ScreenCast", "version"), G_VARIANT_TYPE("(v)"), G_DBUS_CALL_FLAGS_NONE, 2000, nullptr, nullptr);
    unsigned version = 1;
    if (versionReply) { GVariant *v; g_variant_get(versionReply, "(v)", &v); if (g_variant_is_of_type(v, G_VARIANT_TYPE_UINT32)) version = g_variant_get_uint32(v); g_variant_unref(v); g_variant_unref(versionReply); }
    if (version >= 4) {
      g_variant_builder_add(&b, "{sv}", "persist_mode", g_variant_new_uint32(2));
      struct stat info{};
      if (lstat(stateFile.c_str(), &info) == 0 && S_ISREG(info.st_mode) && info.st_uid == getuid() && !(info.st_mode & 0077) && info.st_size < 4096) {
        std::ifstream f(stateFile); std::string restore; std::getline(f, restore);
        if (!restore.empty() && restore.size() < 2048) g_variant_builder_add(&b, "{sv}", "restore_token", g_variant_new_string(restore.c_str()));
      }
    }
    r = request("SelectSources", g_variant_new("(oa{sv})", session.c_str(), &b), name); g_variant_unref(r);
    name = token(); b = options(name);
    r = request("Start", g_variant_new("(osa{sv})", session.c_str(), "", &b), name);
    GVariant *streams = g_variant_lookup_value(r, "streams", G_VARIANT_TYPE("a(ua{sv})"));
    if (!streams || g_variant_n_children(streams) != 1) { if (streams) g_variant_unref(streams); g_variant_unref(r); throw std::runtime_error("Exactly one screen source is required"); }
    GVariant *stream = g_variant_get_child_value(streams, 0), *properties;
    g_variant_get(stream, "(u@a{sv})", &node, &properties);
    guint64 streamSerial = 0;
    if (g_variant_lookup(properties,"pipewire-serial","t",&streamSerial)) serial=std::to_string(streamSerial);
    positioned = g_variant_lookup(properties, "position", "(ii)", &x, &y);
    g_variant_lookup(properties, "size", "(ii)", &width, &height);
    const char *restore = nullptr;
    if (version >= 4 && g_variant_lookup(r, "restore_token", "&s", &restore)) {
      const std::string temp = stateFile + ".tmp";
      { std::ofstream f(temp); f << restore; }
      if (chmod(temp.c_str(), 0600) == 0) rename(temp.c_str(), stateFile.c_str());
    }
    g_variant_unref(properties); g_variant_unref(stream); g_variant_unref(streams); g_variant_unref(r);
    GVariantBuilder empty; g_variant_builder_init(&empty, G_VARIANT_TYPE_VARDICT);
    GUnixFDList *fds = nullptr;
    r = g_dbus_connection_call_with_unix_fd_list_sync(bus, "org.freedesktop.portal.Desktop", "/org/freedesktop/portal/desktop", "org.freedesktop.portal.ScreenCast", "OpenPipeWireRemote", g_variant_new("(oa{sv})", session.c_str(), &empty), G_VARIANT_TYPE("(h)"), G_DBUS_CALL_FLAGS_NONE, 5000, nullptr, &fds, nullptr, &error);
    if (!r) { std::string text = error ? error->message : "PipeWire remote unavailable"; g_clear_error(&error); throw std::runtime_error(text); }
    gint index; g_variant_get(r, "(h)", &index); remote = g_unix_fd_list_get(fds, index, &error);
    g_object_unref(fds); g_variant_unref(r);
    if (remote < 0) { g_clear_error(&error); throw std::runtime_error("Invalid PipeWire remote descriptor"); }
    return dup(remote);
  }
  ~Portal() {
    if (bus && !session.empty()) { GVariant *r = g_dbus_connection_call_sync(bus, "org.freedesktop.portal.Desktop", session.c_str(), "org.freedesktop.portal.Session", "Close", nullptr, nullptr, G_DBUS_CALL_FLAGS_NONE, 1000, nullptr, nullptr); if (r) g_variant_unref(r); }
    if (remote >= 0) close(remote);
    if (bus) g_object_unref(bus);
  }
};
