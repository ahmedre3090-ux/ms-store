// middleware/requireAdmin.js
// يحمي كل المسارات التي تتطلب تسجيل دخول الأدمن.
// لو المستخدم مش مسجل دخول، بيتم تحويله لصفحة /admin/login.

module.exports = function requireAdmin(req, res, next) {
  if (req.session && req.session.adminUserId) {
    return next();
  }
  return res.redirect('/admin/login');
};