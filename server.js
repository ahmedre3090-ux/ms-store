
const express = require("express");
const path = require("path");

const app = express();
const PORT = 3000;

// استقبال البيانات بصيغة JSON
app.use(express.json());

// تشغيل ملفات المتجر
app.use(express.static(path.join(__dirname, "public")));

// الصفحة الرئيسية
app.get("/", (req, res) => {
    res.sendFile(path.join(__dirname, "public", "index.html"));
});

// تشغيل السيرفر
app.listen(PORT, () => {
    console.log("--------------------------------");
    console.log("Mohamed Saad Pharmacy Store");
    console.log(`Server running: http://localhost:${PORT}`);
    console.log("--------------------------------");
});
