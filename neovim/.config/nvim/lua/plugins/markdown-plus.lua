local function move(buf, mode, from, to)
	local map = vim.fn.maparg(from, mode, false, true)
	if map.buffer ~= 1 then
		return
	end
	vim.keymap.del(mode, from, { buffer = buf })
	vim.keymap.set(mode, to, map.rhs, { buffer = buf, desc = map.desc })
end

return {
	"yousefhadder/markdown-plus.nvim",
	version = "*",
	ft = "markdown",
	opts = {
		table = { keymaps = { prefix = "<localleader>mt" } },
	},
	config = function(_, opts)
		require("markdown-plus").setup(opts)

		local ll = vim.g.maplocalleader
		vim.api.nvim_create_autocmd("FileType", {
			group = vim.api.nvim_create_augroup("MarkdownPlusKeys", { clear = true }),
			pattern = "markdown",
			callback = function(args)
				move(args.buf, "n", ll .. "ml", ll .. "mk")
				move(args.buf, "v", ll .. "ml", ll .. "mk")
				for _, mode in ipairs({ "n", "x" }) do
					for _, map in ipairs(vim.api.nvim_buf_get_keymap(args.buf, mode)) do
						if vim.startswith(map.lhs, ll .. "lt") then
							move(args.buf, mode, map.lhs, ll .. "ml" .. map.lhs:sub(#ll + 3))
						end
					end
				end
				move(args.buf, "n", "]b", ll .. "m]")
				move(args.buf, "n", "[b", ll .. "m[")
				move(args.buf, "n", "gd", ll .. "mgd")
			end,
		})
	end,
}
