local vault = vim.fn.expand("~/Documents/notes")

return {
	"obsidian-nvim/obsidian.nvim",
	version = "*",
	cmd = "Obsidian",
	event = {
		"BufReadPre " .. vault .. "/*.md",
		"BufNewFile " .. vault .. "/*.md",
	},
	keys = {
		{ "<leader>oo", "<cmd>Obsidian quick_switch<CR>", desc = "obsidian: Find note" },
		{ "<leader>os", "<cmd>Obsidian search<CR>", desc = "obsidian: Search notes" },
		{ "<leader>on", "<cmd>Obsidian new<CR>", desc = "obsidian: New note" },
		{ "<leader>ot", "<cmd>Obsidian today<CR>", desc = "obsidian: Today's daily note" },
		{ "<leader>ob", "<cmd>Obsidian backlinks<CR>", desc = "obsidian: Backlinks" },
	},
	opts = {
		legacy_commands = false,
		workspaces = { { name = "notes", path = vault } },
		picker = { name = "snacks.picker" },
		frontmatter = { enabled = false },
		note_id_func = function(title)
			return title or os.date("%Y%m%d%H%M%S")
		end,
		attachments = { folder = "/" },
		callbacks = {
			enter_note = function()
				vim.opt_local.conceallevel = 2
			end,
		},
	},
}
