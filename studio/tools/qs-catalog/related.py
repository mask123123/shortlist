from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urljoin

from bs4 import BeautifulSoup
from fetch import cached, run


def related():
    u = "https://www.birmingham.ac.uk/study/postgraduate/subjects"
    a = BeautifulSoup(cached(u)[1] or "", "html.parser")
    return {
        "birmingham.ac.uk": list(
            dict.fromkeys(
                urljoin(u, x["href"])
                for x in a.select('a[href^="/study/postgraduate/subjects/"]')
            )
        )[:120],
        "lu.se": [
            "https://www.lunduniversity.lu.se/study/courses-programmes/%2A/educations/"
            + str(i)
            + "/undefined"
            for i in range(2, 60)
        ],
    }


if __name__ == "__main__":
    with ThreadPoolExecutor(2) as pool:
        list(pool.map(run, related().items()))
