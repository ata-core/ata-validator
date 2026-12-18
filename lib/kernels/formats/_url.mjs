let _init_urlS
const _init_url = () => { const _urlp=/^https?:\/\/[a-z]+(?:\.[a-z]+)*(?:[/?#]|$)/,_urlh=/^https?:\/\/(?:[a-z\d]+(?:-[a-z\d]+)*\.)*[a-z]+(?::\d{1,4})?(?:[/?#]|$)/;function _url(_s){if(_urlp.test(_s)||_urlh.test(_s))return true;if(!_s.includes(":"))return false;if(URL.canParse&&URL.canParse(_s))return true;try{return !!new URL(_s)}catch{return false}}; return { _url } }
function _url (a, b) { return (_init_urlS || (_init_urlS = _init_url()))._url(a, b) }
export { _url }
