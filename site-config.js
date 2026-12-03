// Site-wide settings for Neighbourhood Drive.
//
// ionToken: a Cesium ion access token that every visitor shares, so Google's photorealistic 3D works
// without anyone pasting a key. Anyone can read it in the page source, so only use a token made for
// this website: Cesium ion → Access Tokens → Create token → scope "assets:read", asset
// "Google Photorealistic 3D Tiles" only, and under Allowed URLs add https://szeszeming2-lgtm.github.io
// It uses the token owner's free monthly allowance. Leave it empty to turn the shared access off.
window.ND_SITE = window.ND_SITE || {
  ionToken: '',
};
