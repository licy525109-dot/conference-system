#!/bin/zsh -f
# 双击安装。批量使用 --no-pause，卸载使用 --uninstall。
# --test-dir 仅接受系统临时目录下已有的测试子目录，直接读写其中的 publish.xml。
set -eu
setopt PIPE_FAIL
export PATH=/usr/bin:/bin
umask 077
remove=0
pause=1
tmp=''
dir="$HOME/Library/Containers/com.kingsoft.wpsoffice.mac/Data/.kingsoft/wps/jsaddons"

finish() {
  local rc=$?
  if [[ -n $tmp && -d $tmp ]]; then
    rm -f "$tmp/before" "$tmp/after" || true
    rmdir "$tmp" || true
  fi
  if (( rc )); then print -u2 '操作未完成，请检查目录权限和配置文件。'; fi
  if (( pause )) && [[ -t 0 && -t 1 ]]; then
    read -r '?按回车键结束。' || true
  fi
  return $rc
}
trap finish EXIT
fail() { print -u2 -- "$1"; exit 1; }

while (( $# )); do
  case "$1" in
    --uninstall|-Uninstall) remove=1 ;;
    --no-pause) pause=0 ;;
    --test-dir)
      pause=0
      (( $# >= 2 )) && [[ -d $2 ]] || fail '请指定已有的临时测试子目录。'
      dir=$2
      dir=${dir:A}
      base=${TMPDIR:-/private/tmp}
      [[ $dir == /private/tmp/* || $dir == "${base:A}"/* ]] || fail '测试仅能在系统临时子目录运行。'
      shift ;;
    *) fail '参数错误。可用 --uninstall、--no-pause、--test-dir 目录。' ;;
  esac
  shift
done

print '观潮会集 · WPS 演示页码同步'
if (( remove )) && [[ ! -e $dir ]]; then print '本插件未安装，无须卸载。'; exit 0; fi
[[ ! -L $dir ]] || fail '加载项目录为链接，请人工检查。'
mkdir -p "$dir"
cd -P -- "$dir"
file=publish.xml
[[ ! -L $file && ( ! -e $file || -f $file ) ]] || fail '配置路径异常，已停止。'
tmp=$(mktemp -d .GuanChaoLive.XXXXXXXX)
existing=0
if [[ -f $file ]]; then
  existing=1
  cp "$file" "$tmp/before"
else
  print '<jsplugins/>' > "$tmp/before"
fi
# 不解析文档类型或外部实体，无法识别的已有配置保持原样。
if ! iconv -f UTF-8 -t UTF-8 "$tmp/before" >/dev/null 2>&1 ||
   ! LC_ALL=C tr -d '\000' <"$tmp/before" | cmp -s - "$tmp/before" ||
   LC_ALL=C grep -aiq '<!DOCTYPE' "$tmp/before" ||
   ! xmllint --nonet --noout "$tmp/before" 2>/dev/null ||
   [[ $(xmllint --nonet --xpath 'count(/jsplugins)' "$tmp/before") != 1 ]]; then
  fail 'publish.xml 格式异常。原文件已保留，请从备份恢复或修复后重试。'
fi
selector="/jsplugins/*[self::jspluginonline or self::jsplugin][@name='GuanChaoLive' and @type='wpp']"
url='https://admin.guanchaohuiji.com/wps-live/'
matches=$(xmllint --nonet --xpath "count($selector)" "$tmp/before")
if (( remove && matches == 0 )); then print '本插件未安装，无须卸载。'; exit 0; fi
if (( !remove && matches == 1 )) &&
   [[ $(xmllint --nonet --xpath "count(${selector}[self::jspluginonline and @url='$url' and @enable='true'])" "$tmp/before") == 1 ]]; then
  print '本插件已安装，配置未变。'
  exit 0
fi

xsltproc --nonet --novalid --nowrite --stringparam remove "$remove" --stringparam url "$url" - "$tmp/before" >"$tmp/after" <<'XSL'
<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
  <xsl:output method="xml" encoding="UTF-8" indent="no"/>
  <xsl:param name="remove"/>
  <xsl:param name="url"/>
  <xsl:template match="@*|node()">
    <xsl:copy><xsl:apply-templates select="@*|node()"/></xsl:copy>
  </xsl:template>
  <xsl:template match="/jsplugins/*[self::jspluginonline or self::jsplugin][@name='GuanChaoLive' and @type='wpp']"/>
  <xsl:template match="/jsplugins">
    <xsl:copy>
      <xsl:apply-templates select="@*|node()"/>
      <xsl:if test="$remove='0'">
        <jspluginonline name="GuanChaoLive" type="wpp" url="{$url}" enable="true" install="https://admin.guanchaohuiji.com"/>
      </xsl:if>
    </xsl:copy>
  </xsl:template>
</xsl:stylesheet>
XSL
xmllint --nonet --noout "$tmp/after"
[[ $(xmllint --nonet --xpath "count($selector)" "$tmp/after") == $((1-remove)) ]] || fail '写入前校验未通过。'
if (( existing )); then
  backup=$(mktemp "publish.xml.$(date +%Y%m%d-%H%M%S).XXXXXX")
  cp "$tmp/before" "$backup"
  print "原配置备份：$PWD/$backup"
  [[ ! -L $file ]] && cmp -s "$file" "$tmp/before" || fail 'WPS 配置已变化，请重试。'
  mv -f "$tmp/after" "$file"
else
  ln "$tmp/after" "$file" || fail 'WPS 配置已变化，请重试。'
fi
if (( remove )); then print '已移除本插件。'; else print '已写入本插件配置。'; fi
print '请保存文档，完全退出 WPS 后重新打开演示文稿。'
