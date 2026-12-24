interface Pagination {
    currentPage: number;
    limitItems: number;
    totalPage?: number;
}

const MAX_PAGE = 100_000;

/**
 * Tính skip/totalPage. Không mutate object đầu vào; page được kẹp trong [1, max(1, totalPage)]
 * để tránh skip khổng lồ (page quá lớn → lỗi 500) hoặc page âm/NaN.
 */
const paginationHelper = (
    pagination: Pagination,
    query: { page?: string },
    countProducts: number
): Pagination & { skip: number } => {
    const limitItems = Math.max(1, Math.floor(Number(pagination.limitItems) || 1));
    const total = Math.max(0, Number(countProducts) || 0);
    const totalPage = Math.ceil(total / limitItems);

    let currentPage = Math.floor(Number(pagination.currentPage) || 1);
    if (query.page !== undefined && query.page !== null && query.page !== '') {
        const parsed = parseInt(String(query.page), 10);
        if (Number.isFinite(parsed)) currentPage = parsed;
    }
    currentPage = Math.min(Math.max(1, currentPage), Math.max(1, Math.min(totalPage, MAX_PAGE)));

    const skip = (currentPage - 1) * limitItems;
    return { ...pagination, currentPage, limitItems, skip, totalPage };
};

export default paginationHelper;
