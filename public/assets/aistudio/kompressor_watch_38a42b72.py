# -*- coding: utf-8 -*-
"""
Мониторинг компрессоров СКУ: раз в минуту снимает сводку и пишет в CSV/журнал.

    python kompressor_watch.py                 # опрос каждые 60 с, бесконечно
    python kompressor_watch.py --once          # один цикл
    python kompressor_watch.py --interval 60 --houses 192.168.3.105 192.168.3.109 192.168.3.44

Использует протокол из kompressor_probe.py (TCP :1966, JSON+zlib, 25 float).
"""
import os, sys, time, csv, argparse, datetime

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import kompressor_probe as kp

APP_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)),
                       "Qt_Kompressor_v108_Ekran_Win_v1_x32", "Qt_Kompressor_v108_Ekran_Win_v1_x32")
CALIB_FILE = os.path.join(APP_DIR, "Config", "Kompressor_Kalibrovka_config_prd.txt")

# компактные группы для сводки
PRESS = [("Pinput", "Pвх"), ("Pres", "Pрес"), ("Pdiff_oil", "ΔPм"), ("Pcooling", "Pохл"),
         ("Ppnevmo", "Pпнев"), ("Prec_1", "Pр1"), ("Prec_2", "Pр2"), ("Prec_3", "Pр3"),
         ("Prec_4", "Pр4"), ("Prec_5", "Pр5"), ("Poil_1", "Pм1"), ("Poil_2", "Pм2")]
TEMP = [("Toil", "Tм"), ("Tgas_out", "Tгаз"), ("Tcooling", "Tохл")] + \
       [("Tres_%d" % i, "Tр%d" % i) for i in range(1, 9)] + [("Vibra_1", "V1"), ("Vibra_2", "V2")]


def snapshot(ip, calib, timeout=6.0, tries=3, gap=3.0):
    t0 = time.time()
    r = None
    err = None
    for a in range(tries):
        try:
            r = kp.fetch(ip, timeout=timeout)
            break
        except Exception as e:
            err = "%s: %s" % (type(e).__name__, e)
            if a + 1 < tries:
                time.sleep(gap)
    if r is None:
        return {"ts": datetime.datetime.now().strftime("%H:%M:%S"), "ip": ip,
                "err": err, "dt": time.time() - t0}
    rows = kp.decode_sensors(r, calib)
    vals = {name: val for name, _ru, _raw, val in rows}
    return {"ts": datetime.datetime.now().strftime("%H:%M:%S"), "ip": ip, "dt": time.time() - t0,
            "name": r.get("xUniqName", ""), "ver": r.get("Versiya", ""), "plk": r.get("Ver_PLK", ""),
            "pusk": bool(r.get("Pusk_True")), "xm3": r.get("xm3", ""), "xm4": r.get("xm4", ""),
            "x9": r.get("x9", ""), "B": [r.get("B%d" % i) for i in range(1, 19)],
            "vals": vals, "raw": r}


def fmt_snap(s):
    if "err" in s:
        return "%s  %-15s  ОШИБКА: %s" % (s["ts"], s["ip"], s["err"])
    v = s["vals"]
    g = lambda lst: " ".join("%s=%.2f" % (lbl, v[key]) for key, lbl in lst if key in v and abs(v[key]) > 0.0005)
    return ("%s  %-15s  %-28s %s | наработка %s | до ТО %s (%s)\n"
            "          %s\n"
            "          %s") % (
        s["ts"], s["ip"], s["name"], "ПУСК" if s["pusk"] else "стоп ", s["xm3"], s["xm4"], s["x9"],
        g(PRESS), g(TEMP))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--interval", type=int, default=60)
    ap.add_argument("--once", action="store_true")
    ap.add_argument("--timeout", type=float, default=6.0)
    ap.add_argument("--houses", nargs="+", default=["192.168.3.105", "192.168.3.109", "192.168.3.44"])
    ap.add_argument("--log", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), "kompressor_watch.csv"))
    a = ap.parse_args()

    calib = kp.load_calib(CALIB_FILE)
    new = not os.path.exists(a.log)
    f = open(a.log, "a", newline="", encoding="utf-8")
    w = csv.writer(f)
    if new:
        w.writerow(["datetime"] + ["%s" % n for n, _ in kp.CHANNELS] +
                   ["xm3", "xm4", "x9", "pusk", "B1..B18", "ip", "name"])

    try:
        while True:
            print("=" * 78)
            print(datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S"))
            for ip in a.houses:
                s = snapshot(ip, calib)
                print(fmt_snap(s))
                if "err" not in s:
                    v = s["vals"]
                    w.writerow([datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")] +
                               ["%.4f" % v[n] for n, _ in kp.CHANNELS] +
                               [s["xm3"], s["xm4"], s["x9"], int(s["pusk"]),
                                ",".join(str(x) for x in s["B"]), ip, s["name"]])
            f.flush()
            if a.once:
                break
            time.sleep(a.interval)
    except KeyboardInterrupt:
        print("остановлено")
    finally:
        f.close()


if __name__ == "__main__":
    main()
